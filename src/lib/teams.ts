// Teams — the GitHub org-teams model (per their docs): workspace
// owners/admins create teams; team admins (maintainers) manage
// membership; boards grant access to a team so every member inherits it;
// a board can belong to many teams. Team admins may also grant their
// team's access to boards they can edit.
//
// One write path (ADR-5, card #132): every write below is a thin
// wrapper over the same per-op functions the MCP create_team /
// update_team / add_team_member / remove_team_member tools run, under
// the caller's own JWT — the role gates, the membership rules and the
// notifications land in ONE transaction, so the two paths cannot
// drift. The ops with no MCP tool yet (set_team_member_role,
// delete_team, reinstate_team, set_board_team_access) live in
// 0106_workspace_write_path.sql and are web-path only for now.
import { createSupabaseRequestClient } from '../server/supabase';
import { friendlyError } from '../server/friendly';
import { pushNotifications, type NewNotification } from '../server/notify';
import { recapTokensForUsers } from './tokens';
import { requireUser as requireLocalUser, requireFreshUser } from './require-user';
import { AuthRequiredError } from './auth-required';
import { orbitFromPostgrest, type OrbitError } from './errors/catalogue';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Client = ReturnType<typeof createSupabaseRequestClient>;

/** The local session gate with this file's throwing contract, for
 *  everyday callers (renaming a team). */
async function requireSignedIn(supabase: Client) {
  const user = await requireLocalUser(supabase);
  if (!user) throw new AuthRequiredError();
  return user;
}

/** The fresh session gate for team MEMBERSHIP and board-grant changes
 *  (including creating, deleting and reinstating a team) — sensitive
 *  actions, so a revoked session is refused at once. */
async function requireFreshSignedIn(supabase: Client) {
  const user = await requireFreshUser(supabase);
  if (!user) throw new AuthRequiredError();
  return user;
}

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

/** The catalogue error the op threw, or null (the caller then throws
 *  the raw message — the old writer's contract for unexpected errors). */
function opError(error: { message: string }): OrbitError | null {
  return orbitFromPostgrest(error);
}

/** Create a team (workspace owners/admins). The creator becomes its admin. */
export async function createTeam(input: {
  workspaceId: string;
  name: string;
  description?: string;
}): Promise<{ id: string }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(input.workspaceId)) throw new Error('Invalid workspace');
  // Fresh gate + the op's role gate (the old requireWsRole read, now
  // the op's FORBIDDEN — one rule for both surfaces).
  const user = await requireFreshSignedIn(supabase);
  const { data, error } = await supabase.rpc('mcp_create_team', {
    p_user_id: user.id,
    p_arg: {
      workspace_id: input.workspaceId,
      name: String(input.name ?? ''),
      description: String(input.description ?? '').slice(0, 500),
    } as never,
  });
  if (error) {
    const orbit = opError(error);
    if (orbit?.code === 'FORBIDDEN') {
      throw friendlyError('Only workspace owners and admins can do that');
    }
    if (orbit?.code === 'VALIDATION') {
      throw new Error('Team name cannot be empty');
    }
    throw orbit ?? new Error(error.message);
  }
  const id = (data as { data?: { team_id?: string } } | null)?.data?.team_id;
  if (!id) throw new Error('Could not create the team');
  return { id };
}

/** Rename a team / edit its description (ws owner/admin or team admin). */
export async function updateTeam(input: {
  teamId: string;
  name?: string;
  description?: string;
}): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(input.teamId)) throw new Error('Invalid team');
  const user = await requireSignedIn(supabase);
  const patch: { name?: string; description?: string } = {};
  if (input.name !== undefined) {
    const name = String(input.name ?? '')
      .trim()
      .slice(0, 60);
    if (!name) throw new Error('Team name cannot be empty');
    patch.name = name;
  }
  if (input.description !== undefined) {
    patch.description = String(input.description ?? '').slice(0, 500);
  }
  if (Object.keys(patch).length === 0) return true;
  // One write path (ADR-5): the same per-op function the MCP
  // update_team tool runs. A team the caller can't see used to be a
  // silent no-op; the op says NOT_FOUND now — honest for both surfaces.
  const { error } = await supabase.rpc('mcp_update_team', {
    p_user_id: user.id,
    p_arg: { team_id: input.teamId, ...patch } as never,
  });
  if (error) throw opError(error) ?? new Error(error.message);
  return true;
}

/** Decommission a team (workspace owners/admins): the row STAYS with a
 *  deactivated_at stamp — old @mentions keep resolving the name — while
 *  board grants are dropped (a reinstate starts fresh). */
export async function deleteTeam(teamId: string): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(teamId)) throw new Error('Invalid team');
  const user = await requireFreshSignedIn(supabase);
  // One write path (ADR-5): the role gate, the member-count precondition
  // and the grant strip land in ONE transaction — the op carries the
  // count in the error detail so the old friendly wording survives.
  const { error } = await supabase.rpc('mcp_delete_team', {
    p_user_id: user.id,
    p_arg: { team_id: teamId } as never,
  });
  if (error) {
    const orbit = opError(error);
    if (orbit?.code === 'NOT_FOUND') throw friendlyError('Team not found');
    if (orbit?.code === 'FORBIDDEN') {
      throw friendlyError('Only workspace owners and admins can do that');
    }
    if (orbit?.code === 'PRECONDITION') {
      const members = Number(orbit.detail?.members ?? 0);
      throw friendlyError(
        `This team still has ${members} member${members === 1 ? '' : 's'} — remove them first (or deactivate the team once it's empty)`,
      );
    }
    throw orbit ?? new Error(error.message);
  }
  return true;
}

/** Reinstate a decommissioned team: same id, same name — mentions in old
 *  messages link up again; membership is granted fresh. */
export async function reinstateTeam(teamId: string): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(teamId)) throw new Error('Invalid team');
  const user = await requireFreshSignedIn(supabase);
  const { error } = await supabase.rpc('mcp_reinstate_team', {
    p_user_id: user.id,
    p_arg: { team_id: teamId } as never,
  });
  if (error) {
    const orbit = opError(error);
    if (orbit?.code === 'NOT_FOUND') throw friendlyError('Team not found');
    if (orbit?.code === 'FORBIDDEN') {
      throw friendlyError('Only workspace owners and admins can do that');
    }
    throw orbit ?? new Error(error.message);
  }
  return true;
}

/** Add a member to a team (ws owner/admin or team admin). */
export async function addTeamMember(input: {
  teamId: string;
  userId: string;
  role?: 'admin' | 'member';
}): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(input.teamId) || !UUID.test(input.userId)) throw new Error('Invalid member');
  const actor = await requireFreshSignedIn(supabase);
  // One write path (ADR-5): the workspace-membership gate and the
  // 'team_added' notification are the op's now — they land with the
  // upsert, in ONE transaction.
  const { data, error } = await supabase.rpc('mcp_add_team_member', {
    p_user_id: actor.id,
    p_arg: {
      team_id: input.teamId,
      user_id: input.userId,
      ...(input.role ? { role: input.role } : {}),
    } as never,
  });
  if (error) {
    const orbit = opError(error);
    if (orbit?.code === 'NOT_FOUND') throw friendlyError('Team not found');
    if (orbit?.code === 'VALIDATION') {
      throw new Error('That person is not a workspace member');
    }
    throw orbit ?? new Error(error.message);
  }
  // A team-admin seat can change the board-creation gate for them —
  // their saved MCP tokens follow the new capability.
  await recapTokensForUsers([input.userId]);
  await pushOpNotifications(data);
  return true;
}

/** Change a member's team role (ws owner/admin, or team admin for members). */
export async function setTeamMemberRole(input: {
  teamId: string;
  userId: string;
  role: 'admin' | 'member';
}): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(input.teamId) || !UUID.test(input.userId)) throw new Error('Invalid member');
  const user = await requireFreshSignedIn(supabase);
  // One write path (ADR-5): update-only semantics — the op never
  // inserts, and a blocked or missing row stays a no-op, like the old
  // writer. No MCP tool calls it yet.
  const { error } = await supabase.rpc('mcp_set_team_member_role', {
    p_user_id: user.id,
    p_arg: {
      team_id: input.teamId,
      user_id: input.userId,
      role: input.role,
    } as never,
  });
  if (error) throw opError(error) ?? new Error(error.message);
  await recapTokensForUsers([input.userId]);
  return true;
}

/** Remove a member from a team (ws owner/admin, or team admin for members). */
export async function removeTeamMember(input: {
  teamId: string;
  userId: string;
}): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(input.teamId) || !UUID.test(input.userId)) throw new Error('Invalid member');
  const actor = await requireFreshSignedIn(supabase);
  // One write path (ADR-5): the delete and the 'team_removed'
  // notification land in ONE transaction. A missing member used to be a
  // silent success (that still notified); the op says NOT_FOUND now —
  // consistent with the MCP remove_team_member tool.
  const { data, error } = await supabase.rpc('mcp_remove_team_member', {
    p_user_id: actor.id,
    p_arg: { team_id: input.teamId, user_id: input.userId } as never,
  });
  if (error) throw opError(error) ?? new Error(error.message);
  await recapTokensForUsers([input.userId]);
  await pushOpNotifications(data);
  return true;
}

/**
 * Grant (or clear with null) a team's access to a board. Members who
 * gain or lose their ONLY way in are notified (the access-change rule,
 * team edition).
 */
export async function setBoardTeamAccess(input: {
  boardId: string;
  teamId: string;
  access: 'edit' | 'view' | null;
}): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(input.boardId) || !UUID.test(input.teamId)) throw new Error('Invalid grant');
  // Sensitive (a board access grant, team flavor): fresh.
  const user = await requireFreshSignedIn(supabase);
  // One write path (ADR-5): the grant/clear and the gaining/losing
  // notifications land in ONE transaction; the op result carries the
  // inserted rows for the web push fan-out. No MCP tool calls it yet.
  const { data, error } = await supabase.rpc('mcp_set_board_team_access', {
    p_user_id: user.id,
    p_arg: {
      board_id: input.boardId,
      team_id: input.teamId,
      access: input.access,
    } as never,
  });
  if (error) throw opError(error) ?? new Error(error.message);
  await pushOpNotifications(data);
  return true;
}
