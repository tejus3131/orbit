// Board-level mutations: create, settings (rename / description /
// access delegation) and delete. Every write goes through the per-op
// functions under the caller's own JWT (ADR-5's single write path), so
// web and MCP cannot drift.
import { createSupabaseRequestClient } from '../../server/supabase';
import { AuthRequiredError } from '../auth-required';
import { OrbitError, orbitFromPostgrest } from '../errors/catalogue';
import { requireFreshUser } from '../require-user';
import { logError } from '../logger';
import { assertId, cleanText, currentWorkspaceId, requireUser, UUID } from './helpers';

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
 * Delete a board. Without `purge` this refuses while the board holds any
 * card (the capsule's accidental-loss guard). With `purge` it takes the
 * sanctioned end-of-life path (0061's purge_board RPC): the whole board —
 * cards, comments, every event — goes permanently. The UI only passes
 * purge after an explicit typed confirmation; owners / workspace
 * owners+admins only (the RPC re-checks).
 */
export async function deleteBoard(boardId: string, purge?: boolean): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(boardId, 'board id');
  // A purge destroys the board's cards for good: fresh. Deleting an
  // empty board stays everyday.
  if (purge && !(await requireFreshUser(supabase))) throw new AuthRequiredError();
  const user = await requireUser(supabase);
  // One write path (ADR-5): the same per-op function the MCP delete_board
  // tool runs — the safe-deletion precondition (a board with cards
  // refuses without force) and the sanctioned purge (0061's purge_board)
  // both live in the op, identical for web and MCP. Non-catalogue
  // failures stay generic instead of leaking provider text.
  const { error } = await supabase.rpc('mcp_delete_board', {
    p_user_id: user.id,
    p_arg: { board_id: id, ...(purge ? { force: true } : {}) } as never,
  });
  if (!error) return;
  const refusal = orbitFromPostgrest(error);
  // The op words its precondition for agents ("force: true"); a person
  // needs to hear where the confirmation lives instead.
  if (refusal?.code === 'PRECONDITION') {
    throw new OrbitError(
      'PRECONDITION',
      'This board still holds cards — deleting it would remove them permanently. Confirm the delete in board settings.',
    );
  }
  throw refusal ?? new Error('Could not delete that board');
}
