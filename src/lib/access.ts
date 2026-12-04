// The mention-access flow — the "they can't see this board" moment.
//
// A mention on a board the mentioned user can't see never notifies them
// (the ops filter those out). Instead the author's drawer learns who
// was blocked and can, depending on the board's access_delegation
// setting (admins manage it in board settings):
//   * delegation ON (or the author is a workspace owner/admin): grant
//     board access + notify — the mention lands the moment access does;
//   * delegation OFF: ask the workspace owners/admins — every one of them
//     gets an access_request, and whoever acts first resolves it for
//     everyone: the request disappears from all their lists, the asker
//     is told, and the mentioned person finally gets their mention.
//
// One write path (ADR-5, card #130): grant/request/resolve are thin
// wrappers over the same per-op functions the MCP grant_board_access /
// request_board_access / resolve_access_request tools run, under the
// caller's own JWT — the grants, the withheld mentions, the requests
// and every confirmation land in ONE transaction, so the two paths
// cannot drift. The reads that shape the UI (who is blocked, who the
// admins are) stay here; the op returns its inserted notification rows
// so this wrapper can web-push them (the OS-level push the app always
// sent; the edge function serialises only "data", so agents never see
// the key).
//
// The denied board page's SELF-request (requestSelfBoardAccess, below)
// is the flow's third entry point — the person a 403 page is for, who
// by definition cannot see the board the mention flow reads.
import { createSupabaseRequestClient } from '../server/supabase';
import { requireUser, requireFreshUser } from './require-user';
import { filterInaccessible, pushNotifications, type NewNotification } from '../server/notify';
import { AuthRequiredError } from './auth-required';
import { orbitFromPostgrest } from './errors/catalogue';

/** A team mentioned on a board it can't see — the same panel as users. */
export type BlockedTeam = { teamId: string; name: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Someone the author mentioned who cannot see the board. */
export type BlockedMention = { userId: string; name: string };

/** An op's inserted notification row, as the op returns it (the push
 *  fan-out is the web wrapper's job — the descriptors carry exactly the
 *  fields the push payload needs). */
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

/** Web-push the op's just-inserted rows (best effort, like the app's
 *  insertNotifications always was — a push failure never broke the write). */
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

/** Which of these mentioned users can't see the board (with names). */
export async function checkMentionAccess(
  boardId: string,
  userIds: string[],
): Promise<BlockedMention[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return [];
  if (!UUID.test(boardId)) return [];
  const ids = [...new Set(userIds)].filter((id) => UUID.test(id));
  if (ids.length === 0) return [];
  const blocked = await filterInaccessible(supabase, boardId, ids);
  if (blocked.length === 0) return [];
  const { data: members } = await supabase
    .from('workspace_members')
    .select('user_id, workspace_id, profiles(display_name, email)')
    .in('user_id', blocked)
    .order('created_at');
  const names = new Map(
    (members ?? []).map((row) => {
      const profile = row.profiles as { display_name: string | null; email: string | null } | null;
      return [
        row.user_id as string,
        profile?.display_name ?? profile?.email?.split('@')[0] ?? 'a member',
      ];
    }),
  );
  return blocked.map((userId) => ({ userId, name: names.get(userId) ?? 'a member' }));
}

/**
 * Grant board access to the blocked users and notify everyone: they get
 * their (withheld) mention + an access note, and the granter gets a
 * confirmation row. The op's gate mirrors the board_access INSERT
 * policy exactly (delegation ON + editor, or workspace owner/admin) —
 * the same rule RLS enforced for this path all along.
 */
export async function grantMentionAccess(input: {
  boardId: string;
  userIds: string[];
  cardId?: string | null;
  body?: string | null;
}): Promise<{ granted: BlockedMention[] }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (a board access grant): verified against Supabase Auth so a
  // revoked session is refused at once.
  const auth = await requireFreshUser(supabase);
  if (!auth) throw new AuthRequiredError();
  if (!UUID.test(input.boardId)) throw new Error('Invalid board id');
  const blocked = await checkMentionAccess(input.boardId, input.userIds);
  if (blocked.length === 0) return { granted: [] };
  // One write path (ADR-5): the same per-op function the MCP
  // grant_board_access tool runs, under the caller's own JWT.
  const { data, error } = await supabase.rpc('mcp_grant_board_access', {
    p_user_id: auth.id,
    p_arg: {
      board_id: input.boardId,
      user_ids: blocked.map((person) => person.userId),
      ...(input.cardId ? { card_id: input.cardId } : {}),
      ...(input.body != null ? { body: input.body } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not grant board access');
  await pushOpNotifications(data);
  return { granted: blocked };
}

/**
 * Ask the workspace owners/admins to grant access: every one of them gets
 * an access_request notification (except the author). Any of them can
 * then grant or deny from their notification — resolving it dismisses it
 * from every admin's list at once.
 */
export async function requestMentionAccess(input: {
  boardId: string;
  userIds: string[];
  cardId?: string | null;
  body?: string | null;
}): Promise<{ asked: number }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (an access request): verified against Supabase Auth.
  const auth = await requireFreshUser(supabase);
  if (!auth) throw new AuthRequiredError();
  if (!UUID.test(input.boardId)) throw new Error('Invalid board id');
  const { data: board } = await supabase
    .from('boards')
    .select('workspace_id')
    .eq('id', input.boardId)
    .maybeSingle();
  if (!board?.workspace_id) throw new Error('Board not found');
  const blocked = await checkMentionAccess(input.boardId, input.userIds);
  if (blocked.length === 0) return { asked: 0 };
  const { data: admins } = await supabase
    .from('workspace_members')
    .select('user_id')
    .eq('workspace_id', board.workspace_id)
    .in('role', ['owner', 'admin'])
    .neq('user_id', auth.id);
  const recipients = [...new Set((admins ?? []).map((row) => row.user_id as string))];
  if (recipients.length === 0) throw new Error('No workspace admins to ask');
  // One write path (ADR-5): the same per-op function the MCP
  // request_board_access tool runs — one row per admin per subject, and
  // a PENDING request for the same (board, subject) is never re-sent
  // (the op's dedupe, 0090; the old TS writer re-notified on every ask).
  const { data, error } = await supabase.rpc('mcp_request_board_access', {
    p_user_id: auth.id,
    p_arg: {
      board_id: input.boardId,
      user_ids: blocked.map((person) => person.userId),
      ...(input.cardId ? { card_id: input.cardId } : {}),
      ...(input.body != null ? { body: input.body } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not request board access');
  await pushOpNotifications(data);
  // The op counts what THIS call sent (admins × subjects, minus any
  // pending dedupe) — the truthful number for the drawer's toast.
  const asked = (data as { data?: { asked?: number } } | null)?.data?.asked;
  return { asked: typeof asked === 'number' ? asked : recipients.length };
}

/**
 * An admin resolves an access request (a person OR a team): grant clears
 * it for every admin (the asker is told, the subject gets their mention +
 * access), deny clears it too (the asker is told). The role check is the
 * op's (workspace owners/admins only) — the UI only shows the buttons to
 * them, but the server re-verifies.
 */
export async function resolveAccessRequest(input: {
  boardId: string;
  userId?: string | null;
  teamId?: string | null;
  grant: boolean;
}): Promise<{ ok: true }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (resolves an access request, grants board access): verified
  // against Supabase Auth.
  const auth = await requireFreshUser(supabase);
  if (!auth) throw new AuthRequiredError();
  if (!UUID.test(input.boardId)) throw new Error('Invalid request');
  const isTeam = Boolean(input.teamId && UUID.test(input.teamId));
  if (!isTeam && !(input.userId && UUID.test(input.userId))) {
    throw new Error('Invalid request');
  }
  // One write path (ADR-5): the same per-op function the MCP
  // resolve_access_request tool runs — the dismiss (cross-user rows, the
  // op's SECURITY DEFINER helper), the grant, the withheld mentions'
  // re-delivery and every confirmation land in ONE transaction.
  const { data, error } = await supabase.rpc('mcp_resolve_access_request', {
    p_user_id: auth.id,
    p_arg: {
      board_id: input.boardId,
      ...(isTeam ? { team_id: input.teamId! } : { user_id: input.userId! }),
      grant: input.grant,
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not resolve the access request');
  await pushOpNotifications(data);
  return { ok: true };
}

/**
 * The denied board page's self-request (card #119): the 403 viewer asks
 * the workspace owners/admins for access to THIS board for themselves.
 * The op (0109) is SECURITY DEFINER — board RLS hides the row from
 * exactly this caller, which is why the mention flow above cannot serve
 * it — and deliberately non-committal: the reply is identical whether
 * the board is missing, the caller is outside its workspace or the
 * request was recorded, so it can never probe which boards exist. That
 * neutrality also means no rows come back to web-push: the admins'
 * in-app notification (realtime) is the delivery, there is no OS push
 * on this path.
 */
export async function requestSelfBoardAccess(boardId: string): Promise<{ ok: true }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (notifies the workspace admins): verified against Supabase Auth.
  const auth = await requireFreshUser(supabase);
  if (!auth) throw new AuthRequiredError();
  if (!UUID.test(boardId)) throw new Error('Invalid board id');
  const { error } = await supabase.rpc('self_request_board_access', {
    p_user_id: auth.id,
    p_arg: { board_id: boardId } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not request board access');
  return { ok: true };
}

/** Which of these @mentioned teams can't see the board (with names)? */
export async function checkTeamMentionAccess(
  boardId: string,
  teamIds: string[],
): Promise<BlockedTeam[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return [];
  if (!UUID.test(boardId)) return [];
  const ids = [...new Set(teamIds)].filter((id) => UUID.test(id));
  if (ids.length === 0) return [];
  const { data: grants } = await supabase
    .from('board_team_access')
    .select('team_id')
    .eq('board_id', boardId)
    .in('team_id', ids);
  const granted = new Set((grants ?? []).map((row) => row.team_id as string));
  const blocked = ids.filter((id) => !granted.has(id));
  if (blocked.length === 0) return [];
  const { data: teams } = await supabase.from('teams').select('id, name').in('id', blocked);
  return (teams ?? []).map((team) => ({ teamId: team.id, name: team.name }));
}

/**
 * Grant the mentioned teams access and notify everyone: each member gets
 * their (withheld) mention + an access note, the granter gets one
 * confirmation row per team. The op's gate mirrors the
 * board_team_access INSERT policy exactly.
 */
export async function grantTeamMentionAccess(input: {
  boardId: string;
  teamIds: string[];
  cardId?: string | null;
  body?: string | null;
}): Promise<{ granted: BlockedTeam[] }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (a board access grant): verified against Supabase Auth.
  const auth = await requireFreshUser(supabase);
  if (!auth) throw new AuthRequiredError();
  if (!UUID.test(input.boardId)) throw new Error('Invalid board id');
  const blocked = await checkTeamMentionAccess(input.boardId, input.teamIds);
  if (blocked.length === 0) return { granted: [] };
  // One write path (ADR-5): the same per-op function the MCP
  // grant_board_access tool runs (team_ids flavor), under the caller's
  // own JWT.
  const { data, error } = await supabase.rpc('mcp_grant_board_access', {
    p_user_id: auth.id,
    p_arg: {
      board_id: input.boardId,
      team_ids: blocked.map((team) => team.teamId),
      ...(input.cardId ? { card_id: input.cardId } : {}),
      ...(input.body != null ? { body: input.body } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not grant team access');
  await pushOpNotifications(data);
  return { granted: blocked };
}

/**
 * Ask the workspace owners/admins to grant a TEAM access: every one of
 * them gets an access_request about the team, resolvable like the user
 * flavor (grant dismisses it from all their lists at once).
 */
export async function requestTeamMentionAccess(input: {
  boardId: string;
  teamIds: string[];
  cardId?: string | null;
  body?: string | null;
}): Promise<{ asked: number }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (an access request): verified against Supabase Auth.
  const auth = await requireFreshUser(supabase);
  if (!auth) throw new AuthRequiredError();
  if (!UUID.test(input.boardId)) throw new Error('Invalid board id');
  const { data: board } = await supabase
    .from('boards')
    .select('workspace_id')
    .eq('id', input.boardId)
    .maybeSingle();
  if (!board?.workspace_id) throw new Error('Board not found');
  const blocked = await checkTeamMentionAccess(input.boardId, input.teamIds);
  if (blocked.length === 0) return { asked: 0 };
  const { data: admins } = await supabase
    .from('workspace_members')
    .select('user_id')
    .eq('workspace_id', board.workspace_id)
    .in('role', ['owner', 'admin'])
    .neq('user_id', auth.id);
  const recipients = [...new Set((admins ?? []).map((row) => row.user_id as string))];
  if (recipients.length === 0) throw new Error('No workspace admins to ask');
  // One write path (ADR-5): the same per-op function the MCP
  // request_board_access tool runs (team_ids flavor) — with the op's
  // pending-request dedupe (0090).
  const { data, error } = await supabase.rpc('mcp_request_board_access', {
    p_user_id: auth.id,
    p_arg: {
      board_id: input.boardId,
      team_ids: blocked.map((team) => team.teamId),
      ...(input.cardId ? { card_id: input.cardId } : {}),
      ...(input.body != null ? { body: input.body } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not request team access');
  await pushOpNotifications(data);
  // The op counts what THIS call sent (admins × teams, minus any
  // pending dedupe) — the truthful number for the drawer's toast.
  const asked = (data as { data?: { asked?: number } } | null)?.data?.asked;
  return { asked: typeof asked === 'number' ? asked : recipients.length };
}
