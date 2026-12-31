// `/t/:team`: one team, where an @team mention lands. One page per team:
// who's on it (and who administers it), which boards it can reach, its
// description, and its lifecycle (decommissioned teams explain themselves
// and can be reinstated by workspace admins).
// The engine, the missing-team verification
// and the op plumbing live here; panels render from components/team/.
import { Page } from '../../../../components/frame/Page';
import { Title } from '@solidjs/meta';
import { type RouteProps } from '@solidjs/router';
import { Show, createEffect, createMemo, createSignal, onCleanup, onSettled } from 'solid-js';

import { getMe } from '../../../../lib/auth';
import { createEngine } from '../../../../lib/sync';
import { createWorkspaceRt } from '../../../../lib/workspaces/rt-detail';
import {
  getWorkspaceSnapshot,
  EMPTY_DETAIL,
  type WorkspaceDetail,
} from '../../../../lib/workspaces';
import { mergeWorkspaceDetail } from '../../../../lib/workspace-ops';
import { deleteTeam, reinstateTeam, updateTeam } from '../../../../lib/teams';
import { showToast } from '../../../../lib/toasts';
import { EntityLoading } from '../../../../components/members/EntityHeader';
import { EntityColumns, SideList } from '../../../../components/members/EntityPage';
import { errorMessage } from '../../../../lib/error-message';
import { cachePut } from '../../../../lib/cache';
import { brand } from '../../../../lib/brand';
import { namePage } from '../../../../lib/nav/page-name';
import { useOffline } from '../../../../lib/use-offline';
import { TeamHeader } from '../../../../components/team/TeamHeader';
import { DecommissionedBanner } from '../../../../components/team/DecommissionedBanner';
import { TeamMembers } from '../../../../components/team/TeamMembers';
import { TeamCards } from '../../../../components/team/TeamCards';
import { boardPath, teamPath, teamsPath } from '../../../../lib/nav/addresses';

function TeamPage(props: { params: { workspaceId: string; teamId: string } }) {
  const me = createMemo(() => getMe());
  // #255 — every team op here is a direct server call (no outbox):
  // offline the controls say why, disabled; the roster itself renders
  // from the cached workspace detail.
  const offline = useOffline();

  // The rt v2 workspace source (card #291, the only path since #296): the
  // workspace topic folds into the detail folds, no workspaceStream.
  const rt = createWorkspaceRt({
    workspaceId: () => props.params.workspaceId,
    meId: () => me()?.id ?? null,
  });
  onCleanup(() => rt.dispose());
  const engine = createEngine<WorkspaceDetail>({
    // The source owns the stale-while-revalidate seed (the shared
    // ws-detail:<id> cache key — a board visit warms this page and vice versa).
    streamSource: (key) => rt.streamSource(key),
    key: () => props.params.workspaceId,
    empty: EMPTY_DETAIL,
    clone: (snapshot) => ({
      workspace: { ...snapshot.workspace },
      myRole: snapshot.myRole,
      members: snapshot.members.slice(),
      invites: snapshot.invites.slice(),
      boards: snapshot.boards.slice(),
      retiredBoards: snapshot.retiredBoards.slice(),
      access: { ...snapshot.access },
      tags: snapshot.tags.slice(),
      teams: snapshot.teams.map((team) => ({ ...team, members: team.members.slice() })),
      deactivatedTeams: snapshot.deactivatedTeams.slice(),
      teamAccess: Object.fromEntries(
        Object.entries(snapshot.teamAccess).map(([key, value]) => [key, value.slice()]),
      ),
    }),
    merge: mergeWorkspaceDetail,
    status: () => rt.status(),
    // The durable poll keeps the roster cache warm (parity with the
    // board's refresh writeback). EMPTY — no access or a failed read —
    // never writes: a stale seed is recoverable, a wrong empty one is a
    // flash of missing members.
    refresh: async () => {
      const snapshot = await getWorkspaceSnapshot(props.params.workspaceId);
      if (snapshot) {
        cachePut(`ws-detail:${props.params.workspaceId}`, snapshot);
        rt.adopt(snapshot);
      }
      return snapshot ?? EMPTY_DETAIL;
    },
  });

  const detail = createMemo(() => {
    const view = engine.view();
    return view.workspace.id ? view : null;
  });
  const team = createMemo(
    () => detail()?.teams.find((entry) => entry.id === props.params.teamId) ?? null,
  );
  const deactivated = createMemo(
    () => detail()?.deactivatedTeams.find((entry) => entry.id === props.params.teamId) ?? null,
  );
  const teamName = () => team()?.name ?? deactivated()?.name ?? null;
  namePage(
    () => props.params.teamId,
    () => (teamName() ? `@${teamName()}` : null),
  );
  const exists = () => team() !== null || deactivated() !== null;

  // A just-created team can beat the stream to the page: the team link
  // becomes clickable before the teams realtime delta re-emits, and the
  // cached snapshot predates the creation (card #38). The 20s poll would
  // self-heal it, but nobody waits that long — verify with a fresh
  // durable fetch before declaring "doesn't exist". The short delay lets
  // an in-flight stream emission win first; a genuinely missing team
  // simply confirms the message after one extra fetch.
  // The computed value carries the MISSING TEAM'S ID (not a boolean), so
  // navigating from one missing team to another re-arms verification —
  // and while a verification is in flight, the page stays in its
  // loading state instead of flashing "doesn't exist" first.
  // Each attempt is numbered and its timer is cleaned up when the
  // effect re-runs or the page disposes: only the CURRENT attempt may
  // fetch and clear the loading state (a stale attempt finishing after
  // an A → B → A bounce must not unguard the newer verification), and
  // the stream delivering the team mid-delay cancels the fetch outright.
  const [verifyingMissing, setVerifyingMissing] = createSignal<string | null>(null);
  let verificationAttempt = 0;
  createEffect(
    () => {
      if (!detail()) return null;
      return team() === null && deactivated() === null ? props.params.teamId : null;
    },
    (missingTeamId) => {
      if (!missingTeamId) {
        setVerifyingMissing(null);
        return;
      }
      setVerifyingMissing(missingTeamId);
      const attempt = ++verificationAttempt;
      const timer = setTimeout(() => {
        void engine
          .refresh()
          .catch(() => {})
          .finally(() => {
            if (attempt === verificationAttempt) setVerifyingMissing(null);
          });
      }, 300);
      onCleanup(() => {
        clearTimeout(timer);
        verificationAttempt++;
      });
    },
  );

  const isAdmin = () => detail()?.myRole === 'owner' || detail()?.myRole === 'admin';
  const isTeamAdmin = () =>
    team()?.members.some((m) => m.user_id === me()?.id && m.role === 'admin') ?? false;
  const canManage = () => team() !== null && (isAdmin() || isTeamAdmin());

  /** Boards this team can reach: the teamAccess map is keyed by board. */
  const boards = () => {
    const map = detail()?.teamAccess ?? {};
    const out: { boardId: string; boardName: string; access: 'edit' | 'view' }[] = [];
    for (const [boardId, grants] of Object.entries(map)) {
      const grant = grants.find((entry) => entry.teamId === props.params.teamId);
      if (!grant) continue;
      out.push({
        boardId,
        boardName: detail()?.boards.find((b) => b.id === boardId)?.name ?? 'A board',
        access: grant.access,
      });
    }
    return out;
  };

  const action = async (run: () => Promise<unknown>, ok: string) => {
    try {
      await run();
      showToast({ message: ok });
    } catch (cause) {
      showToast({ message: errorMessage(cause, 'Something went wrong'), tone: 'danger' });
    }
  };

  const reinstate = () =>
    void action(
      () => reinstateTeam(props.params.teamId),
      'Team reinstated — add its members fresh',
    );

  return (
    <Page width="4xl">
      <Title>{`${teamName() ? `@${teamName()}` : 'Team'} - ${brand.name}`}</Title>
      <Show
        when={exists()}
        fallback={
          <Show
            when={detail() && !verifyingMissing()}
            fallback={<EntityLoading label="Loading team" />}
          >
            <p class="text-orb-md text-orb-text-2">
              This team doesn't exist in this workspace.{' '}
              <a href={teamsPath(props.params.workspaceId)} class="underline">
                Back to teams
              </a>
            </p>
          </Show>
        }
      >
        <TeamHeader
          name={teamName() ?? undefined}
          description={team()?.description}
          link={teamPath(props.params.teamId)}
          canEdit={canManage()}
          canDeactivate={!!team() && isAdmin()}
          boardNames={boards().map((board) => board.boardName)}
          onSave={async (changes) => {
            await updateTeam({ teamId: props.params.teamId, ...changes });
            showToast({ message: 'Team saved' });
          }}
          onDeactivate={() =>
            void action(() => deleteTeam(props.params.teamId), 'Team deactivated')
          }
        />

        <Show
          when={!deactivated()}
          fallback={<DecommissionedBanner isAdmin={isAdmin} onReinstate={reinstate} />}
        >
          {/* What it can open; who can open a board is set on the board. */}
          <EntityColumns
            side={
              <SideList
                title="Boards"
                rows={boards().map((board) => ({
                  id: board.boardId,
                  label: board.boardName,
                  detail: board.access === 'edit' ? 'Can edit' : 'Can view',
                  href: boardPath(board.boardId, props.params.workspaceId),
                }))}
                empty="None yet. A board gives a team access in its settings."
              />
            }
          >
            <TeamMembers
              workspaceId={props.params.workspaceId}
              teamId={props.params.teamId}
              team={team()}
              workspaceMembers={detail()?.members ?? []}
              isAdmin={isAdmin}
              canManage={canManage}
              onAction={action}
            />
            <TeamCards teamId={props.params.teamId} workspaceId={props.params.workspaceId} />
          </EntityColumns>
        </Show>
      </Show>
    </Page>
  );
}

export default function TeamRoute(props: RouteProps<'/w/:workspaceId/t/:teamId'>) {
  return <TeamPage params={props.params} />;
}
