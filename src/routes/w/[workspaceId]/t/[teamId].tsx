// The team profile — where an @team mention lands. One page per team:
// who's on it (and who administers it), which boards it can reach, its
// description, and its lifecycle (decommissioned teams explain themselves
// and can be reinstated by workspace admins).
// A wiring route (card #137): the engine, the missing-team verification
// and the op plumbing live here; panels render from components/team/.
import { Title } from '@solidjs/meta';
import { liveQuery, useNavigate, type RouteProps } from '@solidjs/router';
import { Show, createEffect, createMemo, createSignal, onCleanup, onSettled } from 'solid-js';

import { getMe } from '../../../../lib/auth';
import { createEngine } from '../../../../lib/sync';
import { flagValue, useFlags } from '../../../../lib/flags/snapshot';
import { createWorkspaceRt } from '../../../../lib/workspaces/rt-detail';
import {
  getWorkspaceSnapshot,
  workspaceStream,
  EMPTY_DETAIL,
  type WorkspaceDetail,
} from '../../../../lib/workspaces';
import { mergeWorkspaceDetail } from '../../../../lib/workspace-ops';
import { reinstateTeam, updateTeam } from '../../../../lib/teams';
import { errorMessage } from '../../../../lib/error-message';
import { cachedStream, cachePut } from '../../../../lib/cache';
import { brand } from '../../../../lib/brand';
import { useOffline } from '../../../../lib/use-offline';
import { TeamHeader } from '../../../../components/team/TeamHeader';
import { DecommissionedBanner } from '../../../../components/team/DecommissionedBanner';
import { TeamMembers } from '../../../../components/team/TeamMembers';
import { TeamBoardAccess } from '../../../../components/team/TeamBoardAccess';

export default function TeamPage(props: RouteProps<'/w/:workspaceId/t/:teamId'>) {
  const navigate = useNavigate();
  const me = createMemo(() => getMe());
  // #255 — every team op here is a direct server call (no outbox):
  // offline the controls say why, disabled; the roster itself renders
  // from the cached workspace detail.
  const offline = useOffline();

  const workspaceLive = liveQuery(workspaceStream, 'workspace');
  // The rt v2 workspace source (card #291): flag ON the topic folds into
  // the same detail folds and workspaceStream is never invoked; flag OFF
  // the v1 stream below runs untouched (A7).
  const flags = useFlags();
  const rtV2 = () => flagValue(flags(), 'rt_v2_workspace');
  const rt = createWorkspaceRt({
    workspaceId: () => props.params.workspaceId,
    enabled: rtV2,
    meId: () => me()?.id ?? null,
  });
  onCleanup(() => rt.dispose());
  const engine = createEngine<WorkspaceDetail>({
    // Stale-while-revalidate like the board page's roster engine — the
    // same cache key (ws-detail:<id>), so a board visit warms this page
    // and vice versa. No more "?" avatars on reload.
    streamSource: (key) =>
      rtV2()
        ? rt.streamSource(key)
        : cachedStream(
            `ws-detail:${key}`,
            () => workspaceLive(key),
            'ws-detail-revalidate',
            'ws-detail-open',
          ),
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
    status: () => (rtV2() ? rt.status() : workspaceLive.status(props.params.workspaceId)),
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

  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);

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
    setError(null);
    try {
      await run();
      setNotice(ok);
    } catch (cause) {
      setError(errorMessage(cause, 'Something went wrong'));
    }
  };

  const reinstate = () =>
    void action(
      () => reinstateTeam(props.params.teamId),
      'Team reinstated — add its members fresh',
    );

  // ── name / description editing (team admins + ws admins) ──────────────
  const [renaming, setRenaming] = createSignal(false);
  const [nameDraft, setNameDraft] = createSignal('');
  const [describing, setDescribing] = createSignal(false);
  const [descriptionDraft, setDescriptionDraft] = createSignal('');

  const saveName = () => {
    const name = nameDraft().trim();
    setRenaming(false);
    if (!name || name === team()?.name) return;
    void action(() => updateTeam({ teamId: props.params.teamId, name }), 'Team renamed ✓');
  };
  const saveDescription = () => {
    const description = descriptionDraft().trim();
    setDescribing(false);
    if (description === (team()?.description ?? '')) return;
    void action(
      () => updateTeam({ teamId: props.params.teamId, description }),
      'Description saved ✓',
    );
  };

  return (
    <main class="mx-auto max-w-3xl px-4 py-10">
      <Title>Team - {brand.name}</Title>
      <Show
        when={exists()}
        fallback={
          <Show
            when={detail() && !verifyingMissing()}
            fallback={<p class="mt-8 text-sm text-neutral-400">Loading…</p>}
          >
            <p class="mt-8 text-sm text-neutral-400">
              This team doesn't exist in this workspace.{' '}
              <a
                href={`/w/${props.params.workspaceId}/members`}
                class="text-indigo-600 underline dark:text-indigo-400"
              >
                Back to members
              </a>
            </p>
          </Show>
        }
      >
        <TeamHeader
          workspaceId={props.params.workspaceId}
          name={team()?.name ?? deactivated()?.name}
          description={team()?.description}
          canEdit={!!team() && canManage()}
          renaming={renaming()}
          nameDraft={nameDraft()}
          describing={describing()}
          descriptionDraft={descriptionDraft()}
          onStartRename={() => {
            setNameDraft(team()?.name ?? '');
            setRenaming(true);
          }}
          onNameInput={setNameDraft}
          onSaveName={saveName}
          onStartDescribe={() => {
            setDescriptionDraft(team()?.description ?? '');
            setDescribing(true);
          }}
          onDescriptionInput={setDescriptionDraft}
          onSaveDescription={saveDescription}
        />

        {/* Decommissioned banner: mentions still resolve, nothing works. */}
        <Show when={deactivated()}>
          <DecommissionedBanner isAdmin={isAdmin} onReinstate={reinstate} />
        </Show>

        <Show when={error()}>
          <p
            role="alert"
            class="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950 dark:text-red-400"
          >
            {error()}
          </p>
        </Show>
        <Show when={notice()}>
          <p class="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
            {notice()}
          </p>
        </Show>

        {/* Members */}
        <TeamMembers
          teamId={props.params.teamId}
          team={team()}
          workspaceMembers={detail()?.members ?? []}
          isAdmin={isAdmin}
          canManage={canManage}
          wsRole={detail()?.myRole === 'owner' ? 'owner' : 'admin'}
          onAction={action}
        />

        {/* Boards the team can reach */}
        <TeamBoardAccess boards={boards()} />
      </Show>
    </main>
  );
}
