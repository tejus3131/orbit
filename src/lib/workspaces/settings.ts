// ── mutations: the workspace itself ────────────────────────────────────────
// Lifecycle and governance: create, rename, the board-creation policy,
// the invite domain allowlist and the delete. RLS is the security layer;
// these server functions add the human rules on top (owner-only actions,
// friendly errors). The bulk-board purge left with #268 — boards retire
// instead, and a workspace deletes only when its boards hold no work.
import { getRequestEvent } from '@solidjs/web';
import { stringifySetCookie } from 'cookie';

import { createSupabaseRequestClient } from '../../server/supabase';
import { requireUser, requireFreshUser } from '../require-user';
import { friendlyError } from '../../server/friendly';
import { recapTokensForUsers } from '../tokens';
import { orbitFromPostgrest } from '../errors/catalogue';
import { WORKSPACE_COOKIE } from './types';
import { readWorkspaceCookie } from './current';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Create a workspace — the signer becomes its owner. New accounts start
 *  with nothing and create (or accept an invite to) one when ready. */
export async function createWorkspace(name: string): Promise<{ id: string }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  const clean = String(name ?? '')
    .trim()
    .slice(0, 80);
  if (!clean) throw new Error('Workspace name cannot be empty');
  const slug = `ws-${user.id.slice(0, 8)}-${Date.now().toString(36)}`;
  // One step: the workspace and its owner.
  const { data: id, error } = await supabase.rpc('create_workspace', {
    p_name: clean,
    p_slug: slug,
  });
  if (error || !id) throw new Error(error?.message ?? 'Could not create the workspace');
  const event = getRequestEvent();
  event?.response.headers.append(
    'set-cookie',
    stringifySetCookie({
      name: WORKSPACE_COOKIE,
      value: id,
      path: '/',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 365,
    }),
  );
  return { id };
}

/** Rename a workspace (owners only). */
export async function renameWorkspace(workspaceId: string, name: string): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(workspaceId)) throw new Error('Invalid workspace');
  const user = await requireUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  // One write path (ADR-5): the per-op function runs the owner gate and
  // the trim/80-cap under the caller's JWT (no MCP tool maps to it yet;
  // the web fn is its only caller, so both checks live in one place).
  const { error } = await supabase.rpc('mcp_update_workspace', {
    p_user_id: user.id,
    p_arg: { workspace_id: workspaceId, name: String(name ?? '') } as never,
  });
  if (error) {
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'FORBIDDEN') throw new Error('Only owners can rename the workspace');
    if (orbit?.code === 'VALIDATION') throw new Error('Workspace name cannot be empty');
    throw orbit ?? new Error(error.message);
  }
  return true;
}

/** Set who may create boards in this workspace (owners only): owners and
 *  admins always can; "team_admins" adds team maintainers; "everyone"
 *  adds every member — the GitHub org setting. */
export async function updateBoardCreation(
  workspaceId: string,
  policy: 'admins' | 'team_admins' | 'everyone',
): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (a governance setting that moves the create-board gate for
  // every member): verified against Supabase Auth so a revoked session is
  // refused at once (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  if (!UUID.test(workspaceId)) throw new Error('Invalid workspace');
  // One write path (ADR-5): the op re-checks the owner gate under the
  // caller's JWT.
  const { error } = await supabase.rpc('mcp_update_workspace', {
    p_user_id: user.id,
    p_arg: { workspace_id: workspaceId, board_creation: policy } as never,
  });
  if (error) {
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'FORBIDDEN') {
      throw new Error('Only owners can change who can create boards');
    }
    throw orbit ?? new Error(error.message);
  }
  // The create-board gate moved for every member; saved tokens follow.
  const { data: members } = await supabase
    .from('workspace_members')
    .select('user_id')
    .eq('workspace_id', workspaceId);
  await recapTokensForUsers((members ?? []).map((row) => row.user_id as string));
  return true;
}

/** Set the invite domain allowlist (owners only). Empty = any address may
 *  be invited; otherwise only addresses at these domains may be. */
export async function updateInviteDomains(
  workspaceId: string,
  domains: string[],
): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (join/domain settings): verified against Supabase Auth so a
  // revoked session is refused at once (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  if (!UUID.test(workspaceId)) throw new Error('Invalid workspace');
  // One write path (ADR-5): the op cleans the list under the same rule
  // this writer had — trim, lowercase, strip one leading '@', drop
  // empties/overlong/malformed entries, first occurrences, cap 50 — so
  // both surfaces can never drift apart.
  const { error } = await supabase.rpc('mcp_update_workspace', {
    p_user_id: user.id,
    p_arg: { workspace_id: workspaceId, invite_domains: domains ?? [] } as never,
  });
  if (error) {
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'FORBIDDEN') {
      throw new Error('Only owners can manage the invite allowlist');
    }
    throw orbit ?? new Error(error.message);
  }
  return true;
}

/** Set the workspace's default colour (owners only), or your own for it; null
 *  goes back to the default. A hue, 0 to 359 (ADR-0035). */
export async function saveWorkspaceColour(
  workspaceId: string,
  kind: 'default' | 'mine',
  hue: number | null,
): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(workspaceId)) throw new Error('Invalid workspace');
  if (!(await requireUser(supabase))) throw new Error('You need to sign in first');
  // The database checks who may change which one, and the number.
  const { error } = await supabase.rpc(
    kind === 'default' ? 'set_workspace_colour' : 'set_my_workspace_colour',
    { p_workspace_id: workspaceId, p_colour: hue as number },
  );
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not save that colour');
  return true;
}

/** Delete a workspace (owners only). Everything inside goes with it. */
export async function deleteWorkspace(workspaceId: string): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(workspaceId)) throw new Error('Invalid workspace');
  // Sensitive (irreversible, owner-only destruction): verified against
  // Supabase Auth so a revoked session is refused at once (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  // One write path (ADR-5): the op runs the whole rule in one
  // transaction — the founding-owner gate, the 0069 deletion-safety
  // preconditions with the counts in the error (the DB trigger stays
  // the guarantee), the delete, and the member capture the cascade
  // would otherwise eat. The members ride the result (outside 'data')
  // because the recap below still needs them.
  const { data, error } = await supabase.rpc('mcp_delete_workspace', {
    p_user_id: user.id,
    p_arg: { workspace_id: workspaceId } as never,
  });
  if (error) {
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'NOT_FOUND') throw new Error('Workspace not found');
    if (orbit?.code === 'FORBIDDEN') {
      throw friendlyError('Only the workspace owner can delete it');
    }
    // PRECONDITION: the friendly counts ride the catalogue detail, and
    // the OrbitError survives production sanitization.
    throw orbit ?? new Error(error.message);
  }
  const members = ((data ?? {}) as { recap_users?: string[] }).recap_users ?? [];
  // Their saved MCP tokens must stop advertising the dying workspace.
  await recapTokensForUsers(members);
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
