// The workspace layer's read side: the workspaces-I'm-in list, the
// members/settings page's detail bundle, and the snapshot the sync
// engine's refresh path asks for. RLS is the security layer for every
// row read; these server functions only shape what the UI sees.

import { GET } from '@solidjs/web/server-functions';
import { createSupabaseRequestClient } from '../../server/supabase';
import { requireUser } from '../require-user';
import { AuthRequiredError } from '../auth-required';
import { offlineQuery, shellRenderHold } from '../offline-query';
import type {
  Invite,
  Member,
  MyWorkspace,
  TeamView,
  WorkspaceDetail,
  WorkspaceRole,
} from './types';
import { myRoleIn, readWorkspaceCookie } from './current';

/** Every workspace I'm in, with the cookie-marked current choice. The
 *  query wraps the server read with the offline contract (#254): an
 *  offline reload serves the saved list, a real answer always wins. */
const readMyWorkspaces = GET(async (): Promise<MyWorkspace[]> => {
  'use server';
  // The offline shell's build render (#254): hold, never answer.
  const hold = shellRenderHold();
  if (hold) return hold;
  const supabase = createSupabaseRequestClient();
  // #251 — a gone session is a POSITIVE refusal, not an empty list:
  // answering [] here is exactly the "create workspace" emptiness a
  // dead session painted on the dashboard (RLS hides every workspace
  // from the anonymous caller, so [] meant "signed in with nothing").
  // The offline wrap (offline-query.ts) rethrows this — only a network
  // failure serves the saved list — so the boundary redirects instead
  // of the chrome rendering the zero-workspace state.
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();

  const prefsRead = supabase.from('person_prefs').select('colour, teams(workspace_id)');
  const { data } = await supabase
    .from('workspace_members')
    .select('role, workspaces(id, name, board_creation, colour)')
    .eq('user_id', user.id) // RLS shows every peer's row too — keep only mine
    .order('created_at');
  // The teams this user administers, per workspace (creation powers).
  const { data: adminRows } = await supabase
    .from('team_members')
    .select('team_id, teams(id, name, workspace_id)')
    .eq('user_id', user.id)
    .eq('role', 'admin');
  const adminTeams = new Map<string, { id: string; name: string }[]>();
  for (const row of (adminRows ?? []) as {
    team_id: string;
    teams: { id: string; name: string; workspace_id: string | null } | null;
  }[]) {
    if (!row.teams?.workspace_id) continue;
    const bucket = adminTeams.get(row.teams.workspace_id) ?? [];
    bucket.push({ id: row.teams.id, name: row.teams.name });
    adminTeams.set(row.teams.workspace_id, bucket);
  }
  // RLS answers with my own rows only.
  const { data: prefs } = await prefsRead;
  const myColours = new Map((prefs ?? []).map((row) => [row.teams?.workspace_id, row.colour]));
  const current = readWorkspaceCookie();
  const list = (data ?? []).flatMap((row) => {
    // The generated types type the join as always-present; it isn't when
    // a membership row lost its workspace (impossible today, but typed so).
    const ws = row.workspaces as {
      id: string;
      name: string;
      board_creation: string;
      colour: number;
    } | null;
    return ws
      ? [
          {
            id: ws.id,
            name: ws.name,
            role: row.role as WorkspaceRole,
            current: false,
            board_creation: (ws.board_creation as MyWorkspace['board_creation']) ?? 'team_admins',
            colour: ws.colour,
            my_colour: myColours.get(ws.id) ?? null,
            team_admin_of: adminTeams.get(ws.id) ?? [],
          },
        ]
      : [];
  });
  // Only the cookie choice is "current" — a stale/absent cookie means
  // NO workspace is selected, and the dashboard shows the picker.
  return list.map((w) => ({ ...w, current: w.id === current }));
});

export const getMyWorkspaces = offlineQuery('workspaces', () => 'workspaces', readMyWorkspaces, []);

/**
 * The workspace page's data, fetched under the caller's session: members,
 * invites (admins see pending ones — RLS), boards, per-board overrides.
 * Shared by the query (SSR + refresh), the plain snapshot fn (the sync
 * engine's refresh), and the live producer's snapshots.
 */
export async function loadWorkspaceDetail(
  supabase: Awaited<ReturnType<typeof createSupabaseRequestClient>>,
  workspaceId: string,
): Promise<WorkspaceDetail | null> {
  const user = await requireUser(supabase);
  // #251 — null is the honest "you're not in this workspace" answer for
  // a member-shaped caller; a gone SESSION is a positive refusal
  // instead, so the members page and the settings drawer never render
  // their empty/denied states over a dead session. The live producer
  // dies on it (its engines' sessionExpired watchers redirect), the
  // refresh paths catch it best-effort, and the routes' boundaries
  // carry the user to sign-in.
  if (!user) throw new AuthRequiredError();

  // One wave, not five (#314): every read here is workspace-scoped or
  // client-side filtered, so none waits on another — the old shape ran
  // myRole → the five-read batch → board_access → teams → the team pair,
  // and on a distant preview stack (~300 ms per Supabase round trip) that
  // serialization alone put a detail load past 1.3 s. myRoleIn joins the
  // batch too: it gates the RESULT below (null for a non-member), not the
  // reads — RLS answers each of them honestly for a non-member, and the
  // gate discards that before anything is shaped.
  const [
    myRole,
    { data: workspace },
    { data: members },
    { data: invites },
    { data: boards },
    { data: tags },
    { data: teamRows },
    { data: accessRows },
    { data: teamAccessRows },
    { data: personRows },
  ] = await Promise.all([
    myRoleIn(supabase, workspaceId),
    supabase
      .from('workspaces')
      .select('id, name, invite_domains, board_creation')
      .eq('id', workspaceId)
      .maybeSingle(),
    supabase
      .from('workspace_members')
      .select('user_id, role, created_at, profiles:accounts(display_name, email, avatar_url)')
      .eq('workspace_id', workspaceId)
      .order('created_at'),
    // RLS hides pending invites from non-admins — that's fine, the UI
    // only shows them to owners/admins anyway.
    supabase
      .from('workspace_invites')
      .select('id, email, role, token, created_at, expires_at')
      .eq('workspace_id', workspaceId)
      .eq('status', 'pending')
      .order('created_at'),
    supabase
      .from('boards')
      .select('id, name, retired_at')
      .eq('workspace_id', workspaceId)
      .order('name'),
    supabase
      .from('tags')
      .select('id, name, description')
      .eq('workspace_id', workspaceId)
      .order('name'),
    // Teams (workspace-scoped) and the board grants, people's and teams',
    // fetched unfiltered and filtered here by this workspace's boards.
    supabase
      .from('teams')
      .select('id, name, description, deactivated_at')
      .eq('workspace_id', workspaceId)
      .eq('kind', 'group')
      .order('name'),
    supabase.from('board_person_grants').select('board_id, user_id, access'),
    supabase.from('board_team_grants').select('board_id, team_id, access'),
    supabase
      .from('teams')
      .select('id, account_id')
      .eq('workspace_id', workspaceId)
      .eq('kind', 'person'),
  ]);
  // (The session half of #251 threw above; this is the member half.)
  if (!myRole) return null;

  const boardIds = (boards ?? []).map((b) => b.id);
  const overrides = (accessRows ?? []).filter((r) => boardIds.includes(r.board_id)) as {
    board_id: string;
    user_id: string;
    access: 'edit' | 'view';
  }[];

  // Team memberships are the one read that genuinely waits: it filters
  // server-side by the team ids just fetched (an unfiltered team_members
  // read would pull every team the caller can see across workspaces).
  const teamIds = (teamRows ?? []).map((t) => t.id);
  const { data: teamMemberRows } =
    teamIds.length > 0
      ? await supabase.from('team_members').select('team_id, user_id, role').in('team_id', teamIds)
      : { data: [] as never[] };
  const deactivatedTeams = (teamRows ?? [])
    .filter((team) => team.deactivated_at !== null)
    .map((team) => ({
      id: team.id,
      name: team.name,
      deactivated_at: team.deactivated_at as string,
    }));
  const teamViews: TeamView[] = (teamRows ?? [])
    .filter((team) => team.deactivated_at === null)
    .map((team) => ({
      id: team.id,
      name: team.name,
      description: team.description ?? '',
      members: (teamMemberRows ?? [])
        .filter((row) => row.team_id === team.id)
        .map((row) => ({ user_id: row.user_id, role: row.role as 'admin' | 'member' })),
    }));
  const teamAccess: Record<string, { teamId: string; access: 'edit' | 'view' }[]> = {};
  for (const row of (teamAccessRows ?? []) as {
    board_id: string;
    team_id: string;
    access: 'edit' | 'view';
  }[]) {
    if (!boardIds.includes(row.board_id)) continue;
    const list = teamAccess[row.board_id] ?? [];
    list.push({ teamId: row.team_id, access: row.access });
    teamAccess[row.board_id] = list;
  }

  const personOf = new Map((personRows ?? []).map((row) => [row.account_id, row.id]));

  return {
    workspace: workspace
      ? {
          ...workspace,
          board_creation: (workspace.board_creation ??
            'team_admins') as WorkspaceDetail['workspace']['board_creation'],
        }
      : { id: workspaceId, name: '', invite_domains: [], board_creation: 'team_admins' },
    myRole,
    members: (members ?? []).map((m) => {
      const joined = m.profiles as {
        display_name: string | null;
        email: string | null;
        avatar_url: string | null;
      } | null;
      return {
        user_id: m.user_id,
        person_id: personOf.get(m.user_id) ?? '',
        role: m.role as WorkspaceRole,
        display_name: joined?.display_name ?? null,
        email: joined?.email ?? null,
        avatar_url: joined?.avatar_url ?? null,
        created_at: m.created_at,
      };
    }),
    invites: (invites ?? []) as Invite[],
    boards: (boards ?? [])
      .filter((b) => b.retired_at === null)
      .map(({ retired_at: _r, ...b }) => b),
    access: Object.fromEntries(overrides.map((o) => [`${o.board_id}:${o.user_id}`, o.access])),
    tags: (tags ?? []) as { id: string; name: string; description: string }[],
    teams: teamViews,
    deactivatedTeams,
    retiredBoards: (boards ?? [])
      .filter((b) => b.retired_at !== null)
      .map((b) => ({ id: b.id, name: b.name, retired_at: b.retired_at as string })),
    teamAccess,
  };
}

/** The members/settings page data (SSR + the engine's refresh). The
 *  offline wrapper (#254) serves the saved bundle on a transport
 *  failure, so an offline reload of the workspace pages paints. */
const readWorkspaceDetail = GET(async (workspaceId: string): Promise<WorkspaceDetail | null> => {
  'use server';
  const supabase = createSupabaseRequestClient();
  return loadWorkspaceDetail(supabase, workspaceId);
});

export const getWorkspaceDetail = offlineQuery(
  'workspace-detail',
  (workspaceId: string) => `workspace-detail:${workspaceId}`,
  readWorkspaceDetail,
  null,
);

/** A one-shot durable snapshot for the sync engine's refresh path. */
export async function getWorkspaceSnapshot(workspaceId: string): Promise<WorkspaceDetail | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  return loadWorkspaceDetail(supabase, workspaceId);
}

/**
 * The workspace's revision cursor alone (migration 0132) — the durable
 * poll's cheap first read (card #308): an unchanged workspace skips the
 * full snapshot entirely (nine reads and the whole detail over the wire
 * for one number). Null when the workspace — or the caller's membership
 * in it — doesn't exist (RLS); the caller then takes the full path and
 * gets the denied/empty answer it should.
 */
export async function getWorkspaceRevision(workspaceId: string): Promise<number | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const { data, error } = await supabase
    .from('workspace_revisions')
    .select('revision')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.revision ?? null;
}

/**
 * The caller's own membership row for the invite-accept relay: the newly
 * joined member announces themselves to everyone viewing the members page.
 */
export async function myProfileForRelay(workspaceId: string): Promise<{
  userId: string;
  role: WorkspaceRole;
  displayName: string | null;
  avatarUrl: string | null;
} | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return null;
  const role = await myRoleIn(supabase, workspaceId);
  if (!role) return null;
  const { data: profile } = await supabase
    .from('accounts')
    .select('display_name, avatar_url')
    .eq('id', user.id)
    .maybeSingle();
  return {
    userId: user.id,
    role,
    displayName: profile?.display_name ?? null,
    avatarUrl: profile?.avatar_url ?? null,
  };
}
