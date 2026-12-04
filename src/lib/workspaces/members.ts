// ── mutations: members ──────────────────────────────────────────────────────
// The membership ops: role changes, leave, remove, and the per-board
// access overrides. RLS is the security layer; these server functions add
// the human rules on top (owner-tier management, self-service limits,
// friendly errors) and fan out the notifications the ops' results carry.
import { getRequestEvent } from '@solidjs/web';
import { stringifySetCookie } from 'cookie';

import { createSupabaseRequestClient } from '../../server/supabase';
import { requireFreshUser } from '../require-user';
import { pushNotifications, type NewNotification } from '../../server/notify';
import { recapTokensForUsers } from '../tokens';
import { orbitFromPostgrest } from '../errors/catalogue';
import { WORKSPACE_COOKIE, type WorkspaceRole } from './types';
import { readWorkspaceCookie } from './current';

/** The op result's just-inserted notification rows, web-pushed (best
 *  effort, like the old insertNotifications always was — a push
 *  failure never broke the write). */
type OpNotification = {
  user_id: string;
  kind: string;
  card_id: string | null;
  board_id: string | null;
  actor_id: string | null;
  subject_id: string | null;
  subject_team_id: string | null;
  body: string | null;
};

async function pushOpNotifications(result: unknown): Promise<void> {
  const rows = ((result as { notifications?: unknown } | null)?.notifications ??
    []) as OpNotification[];
  await pushNotifications(
    rows.map((row) => ({
      userId: row.user_id,
      kind: row.kind as NewNotification['kind'],
      cardId: row.card_id,
      boardId: row.board_id,
      actorId: row.actor_id,
      subjectId: row.subject_id,
      subjectTeamId: row.subject_team_id,
      body: row.body,
    })),
  );
}

/**
 * Change a member's role. Owners manage the owner tier: promoting a member
 * grants co-ownership; demoting an owner is a transfer of responsibility —
 * another owner takes over workspaces.owner_id and the workspace always
 * keeps at least one owner. Nobody changes their own role here (leave or
 * transfer instead).
 */
export async function updateMemberRole(input: {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (role and ownership changes): verified against Supabase Auth
  // so a revoked session is refused at once (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  // One write path (ADR-5): the op runs the whole rule under the caller's
  // JWT, one transaction — the owner-tier gate, the ownerless-workspace
  // guard, the workspaces.owner_id handover (0105's column guard passes:
  // an owner is acting), the override strip on promotion, and the
  // role_changed notification riding the result.
  const { data, error } = await supabase.rpc('mcp_update_member_role', {
    p_user_id: user.id,
    p_arg: {
      workspace_id: input.workspaceId,
      user_id: input.userId,
      role: input.role,
    } as never,
  });
  if (error) {
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'VALIDATION') throw new Error('You cannot change your own role');
    if (orbit?.code === 'NOT_FOUND') throw new Error('That person is not a member');
    throw orbit ?? new Error(error.message);
  }
  // Their saved MCP tokens shrink to what the new role still backs —
  // tools/list stops advertising powers the demotion took away.
  await recapTokensForUsers([input.userId]);
  // The person learns their new role wherever they are.
  await pushOpNotifications(data);
  return true;
}

/**
 * Leave a workspace (self-service). An owner can leave when another owner
    remains — the workspace's owner_id moves to them; the last owner must
    transfer or delete their account instead (no ownerless workspaces).
 */
export async function leaveWorkspace(workspaceId: string): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (a membership change that can hand over workspace
  // ownership): verified against Supabase Auth so a revoked session is
  // refused at once (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');

  // One write path (ADR-5): the op runs the only-owner guard, the
  // workspaces.owner_id handover (the leaving owner still holds the seat
  // when it runs, so 0105's column guard passes). The person's overrides
  // and team seats go in the same transaction (database trigger).
  const { error } = await supabase.rpc('mcp_leave_workspace', {
    p_user_id: user.id,
    p_arg: { workspace_id: workspaceId } as never,
  });
  if (error) {
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'NOT_FOUND') {
      throw new Error('You are not a member of that workspace');
    }
    throw orbit ?? new Error(error.message);
  }
  // Their saved MCP tokens drop this workspace's bucket entirely.
  await recapTokensForUsers([user.id]);

  // This device shouldn't stay pointed at a workspace it left.
  if (readWorkspaceCookie() === workspaceId) {
    const event = getRequestEvent();
    event?.response.headers.append(
      'set-cookie',
      stringifySetCookie({
        name: WORKSPACE_COOKIE,
        value: '',
        path: '/',
        sameSite: 'lax',
        maxAge: 0,
      }),
    );
  }
  return true;
}

/**
 * Remove a member (admins only; owners must be demoted first — use the
 * role change, or the member leaves themselves). Self-exit goes through
 * leaveWorkspace, which handles the owner handover.
 */
export async function removeMember(input: {
  workspaceId: string;
  userId: string;
}): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (removing a member): verified against Supabase Auth so a
  // revoked session is refused at once (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  // One write path (ADR-5): the op runs the admin gate, the
  // demote-owners-first guard and the removal; the person's overrides
  // and team seats go in the same transaction (database trigger).
  const { error } = await supabase.rpc('mcp_remove_member', {
    p_user_id: user.id,
    p_arg: { workspace_id: input.workspaceId, user_id: input.userId } as never,
  });
  if (error) {
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'VALIDATION') {
      throw new Error('Use Leave workspace to remove yourself');
    }
    if (orbit?.code === 'NOT_FOUND') throw new Error('That person is not a member');
    if (orbit?.code === 'PRECONDITION') {
      throw new Error('An owner must be demoted first');
    }
    throw orbit ?? new Error(error.message);
  }
  // Their saved MCP tokens drop this workspace's bucket entirely.
  await recapTokensForUsers([input.userId]);
  return true;
}

/** Set (or clear with null) a member's per-board access override. When
 *  someone goes from NO access to some, they get an access_granted
 *  notification — the moment lands as a toast on whatever screen
 *  they're on. */
export async function setBoardAccess(input: {
  boardId: string;
  userId: string;
  access: 'edit' | 'view' | null;
}): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (board access grants): verified against Supabase Auth so a
  // revoked session is refused at once — one fresh check up front instead
  // of the two auth round trips this function used to make (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  // One write path (ADR-5): the op keeps the old writer's exact rules —
  // no role gate of its own (the board_access policies, delegation
  // included, are the rule), the first-grant note computed before the
  // write, the locked-out note after it. The rows ride the result and
  // the push fan-out happens here.
  const { data, error } = await supabase.rpc('mcp_set_board_access', {
    p_user_id: user.id,
    p_arg: {
      board_id: input.boardId,
      user_id: input.userId,
      access: input.access,
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error(error.message);
  await pushOpNotifications(data);
  return true;
}
