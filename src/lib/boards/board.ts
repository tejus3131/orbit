// Board-level mutations: create, settings (rename / description /
// access delegation), retire and revive. Every write goes through the
// per-op functions under the caller's own JWT (ADR-5's single write
// path), so web and MCP cannot drift.
import { createSupabaseRequestClient } from '../../server/supabase';
import { AuthRequiredError } from '../auth-required';
import { orbitFromPostgrest } from '../errors/catalogue';
import { requireFreshUser } from '../require-user';
import { logError } from '../logger';
import { assertId, cleanText, currentWorkspaceId, requireUser, UUID } from './helpers';
import type { BoardSummary } from './types';

/** The dashboard's provisional board row (#256): the optimistic shape a
 *  queued create paints while the server row is still in flight — every
 *  column the boards engine folds, with the retire columns at their
 *  empty default (a board is never born retired, #268). Client-side
 *  (no 'use server'): the ids it mints become the record's identity. */
export function provisionalBoard(
  name: string,
  description: string,
  creatorPersonId: string,
  workspaceId: string,
): BoardSummary {
  return {
    id: crypto.randomUUID(),
    name,
    created_by: creatorPersonId,
    workspace_id: workspaceId,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    client_op: crypto.randomUUID(),
    access_delegation: false,
    description,
    retired_at: null,
    retired_by: null,
  };
}

/** Create a board with default lists. Returns the new board id.
 *  The workspace's board_creation policy gates who may call this
 *  (owners/admins always; team admins and members per the setting), and
 *  team admins can create FOR one of their teams — it gets access
 *  immediately. */
export async function createBoard(
  name: string,
  clientOp?: string | null,
  description?: string,
  teamId?: string | null,
): Promise<string> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  const boardName = cleanText(name, 'Board name', 80);

  // Boards belong to the current workspace — the cookie choice, validated
  // against MY membership. A stale/absent cookie must never silently
  // redirect the board into a DIFFERENT workspace (the old fall-back-to-
  // first-workspace did exactly that): the only safe fallback is an
  // account with exactly one workspace; anyone else gets a clear error.
  const cookieWorkspaceId = await currentWorkspaceId(supabase);
  let workspaceTarget: string | null = cookieWorkspaceId;
  if (!workspaceTarget) {
    const { data: mine } = await supabase
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', user.id)
      .order('created_at');
    const mineIds = ((mine ?? []) as { workspace_id: string }[]).map((row) => row.workspace_id);
    if (mineIds.length === 1) {
      workspaceTarget = mineIds[0];
    } else if (mineIds.length === 0) {
      throw new Error('No workspace found for this account');
    } else {
      throw new Error(
        'No workspace is selected — open a workspace (or pick one from the switcher) before creating a board',
      );
    }
  }

  // A team-targeted creation: must be one of MY teams (or I'm a ws
  // admin) — validation only; the grant itself is setBoardTeamAccess's.
  const targetTeam = teamId && UUID.test(teamId) ? teamId : null;
  if (targetTeam) {
    const [{ data: me }, { data: myAdminTeams }] = await Promise.all([
      supabase
        .from('workspace_members')
        .select('role')
        .eq('workspace_id', workspaceTarget)
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('team_members')
        .select('team_id, teams!inner(id, workspace_id)')
        .eq('user_id', user.id)
        .eq('role', 'admin')
        .eq('teams.workspace_id', workspaceTarget),
    ]);
    const isWsAdmin = me?.role === 'owner' || me?.role === 'admin';
    const adminTeamIds = (myAdminTeams ?? []).map((row) => row.team_id as string);
    if (!isWsAdmin && !adminTeamIds.includes(targetTeam)) {
      throw new Error('You can only create boards for teams you administer');
    }
  }

  // One write path (ADR-5): the same per-op function the MCP create_board
  // tool runs, under the caller's own JWT — the board_creation policy,
  // the insert, the default lists and the 'created' event land in ONE
  // transaction.
  const { data, error } = await supabase.rpc('mcp_create_board', {
    p_user_id: user.id,
    p_arg: {
      workspace_id: workspaceTarget,
      name: boardName,
      description: String(description ?? '').slice(0, 4000),
      // The provisional-create identity stamp (0012): the sync engine's
      // echo retires the op by it.
      ...(clientOp ? { client_op: clientOp } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not create that board');
  const boardId = (data as { data?: { board_id?: string } } | null)?.data?.board_id;
  if (!boardId) throw new Error('Could not create that board');
  // Team-scoped creation: the team gets access immediately (and each
  // member hears about it — the setBoardTeamAccess grant path notifies).
  if (targetTeam) {
    try {
      const { setBoardTeamAccess } = await import('../teams');
      await setBoardTeamAccess({ boardId, teamId: targetTeam, access: 'edit' });
    } catch (grantError) {
      logError('boards', 'team_board_grant_failed', grantError);
    }
  }
  return boardId;
}

/** Board settings: rename and/or set the description (editors only).
 *  The access-delegation switch — "anyone with access may grant others"
 *  — is owners/admins only, and enforced server-side. */
export async function updateBoard(
  boardId: string,
  patch: { name?: string; description?: string; accessDelegation?: boolean },
) {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(boardId, 'board id');
  const user = await requireUser(supabase);
  const update: Record<string, unknown> = { board_id: id };
  if (patch.name !== undefined) update.name = cleanText(patch.name, 'Board name', 80);
  if (patch.description !== undefined)
    update.description = String(patch.description).slice(0, 4000);
  if (patch.accessDelegation !== undefined) {
    // The delegation flag decides who may grant access on this board —
    // a governance change, so the branch verifies against Supabase Auth
    // and refuses a revoked session at once (card #127). The rename /
    // description path above stays on the local gate.
    if (!(await requireFreshUser(supabase))) throw new AuthRequiredError();
    update.access_delegation = patch.accessDelegation;
  }
  // One write path (ADR-5): the same per-op function the MCP update_board
  // tool runs, under the caller's own JWT — the field updates, the rename
  // event and the delegation gate (workspace owners/admins only) all ride
  // the op's single transaction.
  if (Object.keys(update).length === 1) return;
  const { error } = await supabase.rpc('mcp_update_board', {
    p_user_id: user.id,
    p_arg: update as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not update that board');
}

/**
 * Retire a board (#268): it leaves the dashboard, the pickers and the
 * default search, becomes read-only, and keeps everything — lists,
 * cards, chat, history. Reviving (workspace settings) restores it
 * exactly as it was. The board must hold no OPEN cards (resolved cards
 * stay); the right is the delete right (the member creator or a
 * workspace owner/admin — the RPC re-checks).
 */
export async function retireBoard(boardId: string): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(boardId, 'board id');
  const user = await requireUser(supabase);
  // Retiring is the board's end-of-life action and carries the delete
  // right — the sensitive tier (card #127, the old purge's posture): a
  // session revoked server-side is refused at once.
  if (!(await requireFreshUser(supabase))) throw new AuthRequiredError();
  // One write path (ADR-5): the same per-op function the MCP delete_board
  // tool runs, under the caller's own JWT — the no-open-cards precondition
  // and the delete-tier right are identical for web and MCP, and nothing
  // is ever removed (the op retires; the purge paths are gone from every
  // user surface). Non-catalogue failures stay generic.
  const { data, error } = await supabase.rpc('mcp_delete_board', {
    p_user_id: user.id,
    p_arg: { board_id: id } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not retire that board');
  // False = a teammate retired it first (or a replay): already retired,
  // nothing else to do — the caller's snapshot converges through realtime.
  return Boolean((data as { data?: { retired?: boolean } } | null)?.data?.retired);
}

/**
 * Revive a retired board (#268): it returns to the dashboard, the
 * pickers and the default search, editable again, with everything it
 * kept while retired. The right is the delete right (the RPC re-checks);
 * workspace settings is the surface.
 */
export async function reviveBoard(boardId: string): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(boardId, 'board id');
  const user = await requireUser(supabase);
  // Revive mirrors retire (the lifecycle pair, the delete right's tier):
  // the fresh gate, so a revoked session cannot flip a board back on.
  if (!(await requireFreshUser(supabase))) throw new AuthRequiredError();
  // The MCP revive_board op's twin under the caller's own JWT (ADR-5).
  const { data, error } = await supabase.rpc('mcp_revive_board', {
    p_user_id: user.id,
    p_arg: { board_id: id } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not revive that board');
  // False = it was already live again. The row itself comes back through
  // the boards realtime UPDATE (the boards fold re-snapshots) — no
  // separate fetch here.
  return Boolean((data as { data?: { revived?: boolean } } | null)?.data?.revived);
}

/**
 * The offline outbox's replay for board deletions — and, since #268,
 * the only remaining caller. The queue's records still say "delete" and
 * still replay here (the kind is the surface, not the semantics): the op
 * underneath retires now, which is the replay-safe direction — a record
 * written before the UI even offered retiring lands on the same
 * end-of-life state the button produces, and an already-retired board
 * answers cleanly instead of 404ing the drain.
 */
export async function deleteBoard(boardId: string): Promise<void> {
  await retireBoard(boardId);
}
