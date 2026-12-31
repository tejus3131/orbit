// The public profile view: identity, live status, and the teams we share
// (scoped to MY workspaces — the page is reachable for people you can
// already see), and the open cards of a person or a team.
import { createSupabaseRequestClient } from '../server/supabase';
import { AuthRequiredError } from './auth-required';
import { requireUser } from './require-user';
import { offlineRead } from './offline-query';
import type { WorkspaceRole } from './workspaces';

export type SharedTeam = {
  workspaceId: string;
  workspaceName: string;
  teamId: string;
  teamName: string;
  role: 'admin' | 'member';
};

export type OpenCard = {
  id: string;
  number: number | null;
  title: string;
  boardId: string;
  boardName: string;
  listName: string | null;
  priority: string | null;
};

export type SharedWorkspace = { id: string; name: string; role: WorkspaceRole };

export type PublicProfile = {
  id: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
  status: {
    emoji: string | null;
    label: string | null;
    dnd: boolean;
    clearAt: string | null;
  } | null;
  teams: SharedTeam[];
  /** The workspaces we are both in. Missing in copies saved before it was read. */
  workspaces?: SharedWorkspace[];
  /** Unfinished cards assigned to them on boards I can open. Only read for a
   *  person in one workspace. */
  openCards: OpenCard[];
};

const UUID = /^[0-9a-f-]{36}$/i;

/** Unfinished cards assigned to a team (a person is one too). RLS keeps this
 *  to boards I can open. */
async function cardsOf(
  supabase: ReturnType<typeof createSupabaseRequestClient>,
  teamId: string,
): Promise<OpenCard[]> {
  const { data, error } = await supabase
    .from('card_assignees')
    .select(
      'cards!inner(id, number, title, priority, updated_at, lists(name), boards!inner(id, name, retired_at))',
    )
    .eq('team_id', teamId)
    .is('cards.resolved_at', null)
    .is('cards.boards.retired_at', null)
    .order('cards(updated_at)', { ascending: false })
    .limit(50);
  // Never "no open cards" (and never cached as that) for a failed read.
  if (error) throw new Error('Could not read the open cards');
  return (data ?? []).map((row) => {
    const card = row.cards as unknown as {
      id: string;
      number: number | null;
      title: string;
      priority: string | null;
      lists: { name: string } | null;
      boards: { id: string; name: string };
    };
    return {
      id: card.id,
      number: card.number,
      title: card.title,
      boardId: card.boards.id,
      boardName: card.boards.name,
      listName: card.lists?.name ?? null,
      priority: card.priority,
    };
  });
}

export async function readTeamCards(teamId: string): Promise<OpenCard[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(teamId)) return [];
  if (!(await requireUser(supabase))) throw new AuthRequiredError();
  return cardsOf(supabase, teamId);
}

/** A team's open cards. A failure with nothing saved rejects: "none" is only
 *  ever the server's word. */
export const teamCards = (teamId: string) =>
  offlineRead<OpenCard[]>(`team-cards:${teamId}`, () => readTeamCards(teamId), []);

export async function readUserProfile(
  userId: string,
  personId?: string,
): Promise<PublicProfile | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!UUID.test(userId)) return null;
  const user = await requireUser(supabase);
  if (!user) return null;
  // RLS shows only peers (plus yourself) — a non-peer renders as null.
  const { data: profile } = await supabase
    .from('accounts')
    .select('id, display_name, email, avatar_url')
    .eq('id', userId)
    .maybeSingle();
  if (!profile) return null;
  // Live status (expiry respected).
  let status: PublicProfile['status'] = null;
  // Status lives on the person teams (0145): every team of the account
  // wears the same one; the newest stamp wins.
  const { data: statusRow } = await supabase
    .from('teams')
    .select('status_emoji, status_label, status_clear_at, status_dnd')
    .eq('kind', 'person')
    .eq('account_id', userId)
    .order('status_updated_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (
    statusRow &&
    (statusRow.status_clear_at === null ||
      new Date(statusRow.status_clear_at).getTime() > Date.now())
  ) {
    status = {
      emoji: statusRow.status_emoji ?? null,
      label: statusRow.status_label ?? null,
      dnd: statusRow.status_dnd ?? false,
      clearAt: statusRow.status_clear_at ?? null,
    };
  }
  // The teams we share: their team rows in MY workspaces.
  const teams: SharedTeam[] = [];
  try {
    const { data: mine } = await supabase
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', user.id);
    const wsIds = (mine ?? []).map((row) => row.workspace_id as string);
    if (wsIds.length > 0) {
      const { data: teamRows } = await supabase
        .from('teams')
        .select('id, name, workspace_id, workspaces(name)')
        .in('workspace_id', wsIds)
        .eq('kind', 'group')
        .is('deactivated_at', null);
      const byId = new Map(
        (teamRows ?? []).map((team) => [
          team.id as string,
          {
            teamName: team.name as string,
            workspaceId: team.workspace_id as string,
            workspaceName:
              (team.workspaces as unknown as { name: string | null } | null)?.name ?? '',
          },
        ]),
      );
      if (byId.size > 0) {
        const { data: memberRows } = await supabase
          .from('team_members')
          .select('team_id, role')
          .eq('user_id', userId)
          .in('team_id', [...byId.keys()]);
        for (const row of memberRows ?? []) {
          const team = byId.get(row.team_id as string);
          if (!team) continue;
          teams.push({
            workspaceId: team.workspaceId,
            workspaceName: team.workspaceName,
            teamId: row.team_id as string,
            teamName: team.teamName,
            role: (row.role as 'admin' | 'member') ?? 'member',
          });
        }
      }
    }
  } catch {
    // teams are decoration on the profile — never fatal
  }
  // Both of us: RLS shows only rows of workspaces I am in.
  const { data: places } = await supabase
    .from('workspace_members')
    .select('workspace_id, role, workspaces(name)')
    .eq('user_id', userId);
  const workspaces = (places ?? []).map((row) => ({
    id: row.workspace_id as string,
    name: (row.workspaces as unknown as { name: string | null } | null)?.name ?? '',
    role: row.role as WorkspaceRole,
  }));
  // A person team is per workspace.
  const openCards = personId && UUID.test(personId) ? await cardsOf(supabase, personId) : [];
  return {
    id: profile.id,
    display_name: profile.display_name ?? null,
    email: profile.email ?? null,
    avatar_url: profile.avatar_url ?? null,
    status,
    teams: teams.sort((a, b) => a.teamName.localeCompare(b.teamName)),
    workspaces: workspaces.sort((a, b) => a.name.localeCompare(b.name)),
    openCards,
  };
}

/** A teammate's public profile, wrapped with the offline contract
 *  (#261): network first, the saved copy on a transport failure. A
 *  server "not visible" (null) is the truth and wins; only an
 *  unanswered request falls back — so the page never mistakes a dead
 *  connection for "you don't share a workspace". Not a router query:
 *  the route reads it directly, so the plain `offlineRead` is the
 *  documented wrapper for reads the router does not own. */
export function userProfile(userId: string, personId?: string): Promise<PublicProfile | null> {
  return offlineRead(
    `user-profile:${userId}${personId ? `:${personId}` : ''}`,
    () => readUserProfile(userId, personId),
    null,
  );
}
