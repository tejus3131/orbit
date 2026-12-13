// `/w/:ws`: what is happening here (journeys: Home) — the workspace's boards
// and its recent activity. The boards come from the frame's one source, so the
// left pane and this page change in the same frame.
import { Title } from '@solidjs/meta';
import { useSearchParams, type RouteProps } from '@solidjs/router';
import { For, Loading, Show, createEffect, createMemo, createSignal } from 'solid-js';

import { BoardsSkeleton } from '../../../components/BoardsSkeleton';
import { BoardsMasonry } from '../../../components/dashboard/BoardsMasonry';
import type { DashboardSync } from '../../../components/dashboard/dashboard-sync';
import { NewBoardModal } from '../../../components/dashboard/NewBoardModal';
import { useBoards } from '../../../components/frame/boards-context';
import { Page } from '../../../components/frame/Page';
import { SignedInOnly } from '../../../components/home/SignedInOnly';
import { ActivityFeed } from '../../../components/home/ActivityFeed';
import { GetStarted } from '../../../components/home/GetStarted';
import { OfflineNote } from '../../../components/OfflineNote';
import { refusedOffline } from '../../../components/OfflineToast';
import { StatusPage } from '../../../components/StatusPage';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { getMe } from '../../../lib/auth';
import { brand } from '../../../lib/brand';
import { useEntities } from '../../../lib/entity-store';
import { captureDashboardEmptyShown } from '../../../lib/telemetry';
import { useOffline } from '../../../lib/use-offline';
import { mayCreateBoard } from '../../../lib/workspaces/rights';

function Boards(props: { sync: DashboardSync; workspaceId: string }) {
  const entities = useEntities();
  const offline = useOffline();
  const { engine, workspaces } = props.sync;
  const [search, setSearch] = useSearchParams<{ new?: string }>();
  const [query, setQuery] = createSignal('');
  const [showNewBoard, setShowNewBoard] = createSignal(false);
  const [newName, setNewName] = createSignal('');
  const [newDescription, setNewDescription] = createSignal('');
  /** Team admins create FOR one of their teams (the board gets access). */
  const [teamId, setTeamId] = createSignal('');
  const [confirmingDelete, setConfirmingDelete] = createSignal<string | null>(null);

  const workspace = () => workspaces().find((w) => w.id === props.workspaceId);
  // A new board lands in the current workspace, so the button waits until
  // the address's workspace is the current one.
  const canCreate = () => !!workspace()?.current && mayCreateBoard(workspace());
  const myTeams = () => workspace()?.team_admin_of ?? [];
  const isAdmin = () => workspace()?.role === 'owner' || workspace()?.role === 'admin';

  // `?new=board` is how the left pane and the palette ask for the form.
  createEffect(
    () => (search.new === 'board' && canCreate() ? true : false),
    (asked) => {
      if (!asked) return;
      setShowNewBoard(true);
      setSearch({ new: '' }, { replace: true });
    },
  );

  const create = () => {
    const name = newName().trim();
    // Offline keeps the form as typed, for when the connection is back.
    if (!name || refusedOffline()) return;
    props.sync.addBoard(name, newDescription().trim(), teamId() || null);
    setNewName('');
    setNewDescription('');
    setTeamId('');
    setShowNewBoard(false);
  };

  const boards = () => {
    const q = query().trim().toLowerCase();
    const here = props.sync.allBoards().filter((b) => b.workspace_id === props.workspaceId);
    if (!q) return here;
    return here.filter(
      (b) => b.name.toLowerCase().includes(q) || (b.description ?? '').toLowerCase().includes(q),
    );
  };
  // Dev-only introspection hook (e2e suites + browser debugging).
  (globalThis as Record<string, unknown>).__orbit = {
    engine,
    boardsLive: props.sync.boardsLive,
    boards,
  };

  // The empty state's telemetry (#234): only a resolved stream can paint it,
  // and the memo holds the event to one capture per show.
  const emptyShown = createMemo(() => engine.resolved() && boards().length === 0 && !query());
  createEffect(
    () => emptyShown(),
    (shown) => {
      if (shown) captureDashboardEmptyShown();
    },
  );

  return (
    <div class="mt-6 space-y-6">
      <div class="flex gap-orb-2">
        <Input
          type="search"
          aria-label="Search boards"
          placeholder="Search boards…"
          value={query()}
          onInput={setQuery}
        />
        <Show when={canCreate()}>
          <Button
            disabled={offline()}
            title={offline() ? 'You’re offline: a new board needs a connection' : undefined}
            onClick={() => setShowNewBoard(true)}
          >
            + New board
          </Button>
        </Show>
      </div>

      <OfflineNote label="You’re offline: your boards are here to read" />

      <NewBoardModal
        open={showNewBoard()}
        name={newName}
        description={newDescription}
        teamId={teamId}
        onName={setNewName}
        onDescription={setNewDescription}
        onTeamId={setTeamId}
        myTeams={myTeams}
        showTeamPicker={myTeams().length > 0 && !isAdmin()}
        onClose={() => setShowNewBoard(false)}
        onSubmit={create}
      />

      <BoardsMasonry
        filtered={() => !!query().trim()}
        // Not `canCreate`: offline no workspace is current, and an owner
        // must not read that nothing is shared with them.
        canCreate={() => mayCreateBoard(workspace())}
        syncing={() =>
          engine.failed().length > 0 || engine.ops().some((op) => op.status === 'inFlight')
        }
        resolved={() => engine.resolved()}
        boards={boards}
        isTemp={(boardId) => engine.isTemp(boardId)}
        access={(boardId) => engine.view().access[boardId]}
        members={props.sync.wsMembers}
        canRetire={(board) =>
          !offline() &&
          (isAdmin() ||
            board.created_by ===
              entities.personIdOf(board.workspace_id ?? '', props.sync.me()?.id ?? ''))
        }
        confirmingId={confirmingDelete}
        onAskRetire={setConfirmingDelete}
        onRetire={(boardId) => {
          setConfirmingDelete(null);
          props.sync.retireBoard(boardId);
        }}
      />
    </div>
  );
}

export default function WorkspaceOverview(props: RouteProps<'/w/:workspaceId'>) {
  const me = createMemo(() => getMe());
  return (
    <SignedInOnly me={me}>
      <Overview workspaceId={props.params.workspaceId} />
    </SignedInOnly>
  );
}

function Overview(props: { workspaceId: string }) {
  const sync = useBoards();
  const workspace = () =>
    sync()
      ?.workspaces()
      .find((w) => w.id === props.workspaceId);
  return (
    <Page width="4xl">
      <Title>
        {workspace()?.name ?? 'Workspace'} - {brand.name}
      </Title>
      <h1 class="text-2xl font-semibold tracking-tight">{workspace()?.name ?? 'Workspace'}</h1>
      <Loading fallback={<BoardsSkeleton />}>
        <Show when={sync()} fallback={<BoardsSkeleton />}>
          {(ready) => (
            <Show
              when={workspace()}
              fallback={
                <StatusPage variant="404" message="This workspace doesn't exist, or you left it." />
              }
            >
              <Boards sync={ready()} workspaceId={props.workspaceId} />
              <Show when={ready().wsMembers().length === 1}>
                <GetStarted
                  workspaceId={props.workspaceId}
                  boardId={
                    ready()
                      .allBoards()
                      .find((board) => board.workspace_id === props.workspaceId)?.id
                  }
                />
              </Show>
              <ActivityFeed workspaceId={props.workspaceId} meId={ready().me()?.id ?? ''} />
            </Show>
          )}
        </Show>
      </Loading>
    </Page>
  );
}
