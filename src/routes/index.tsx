import { createMemo, createSignal, createEffect, Show } from 'solid-js';

import { PasskeyPrompt } from '../components/PasskeyPrompt';
import { BoardsMasonry } from '../components/dashboard/BoardsMasonry';
import { CreateWorkspaceCard } from '../components/dashboard/CreateWorkspaceCard';
import { NewBoardModal } from '../components/dashboard/NewBoardModal';
import { WorkspacePickerCard } from '../components/dashboard/WorkspacePickerCard';
import { useEntities } from '../lib/entity-store';
import { createDashboardSync } from '../components/dashboard/dashboard-sync';
import { MembershipWatch } from '../components/MembershipWatch';
import { FailureToasts } from '../components/board/FailureToasts';
import { OfflineFallback } from '../components/OfflineFallback';
import { OfflineNote } from '../components/OfflineNote';
import { refusedOffline } from '../components/OfflineToast';
import { getMe } from '../lib/auth';
import { brand } from '../lib/brand';
import { SeoHead } from '../lib/seo';
import { landingJsonLd } from '../lib/json-ld';
import { captureDashboardEmptyShown } from '../lib/telemetry';
import { useOffline } from '../lib/use-offline';

function BoardsDashboard(props: { profile: () => import('../lib/auth').MeProfile }) {
  // The engine wiring (createEngine, the relay mirrors, the durable
  // queue, the roster) lives in dashboard-sync (card #137); this route
  // stays the wiring file that joins it to the panels below.
  const sync = createDashboardSync();
  const entities = useEntities();
  const { engine, workspaces, currentWorkspaceId } = sync;

  const offline = useOffline();

  // ── search + new-board modal ───────────────────────────────────────
  const [query, setQuery] = createSignal('');
  const [showNewBoard, setShowNewBoard] = createSignal(false);
  const [newName, setNewName] = createSignal('');
  const [newDescription, setNewDescription] = createSignal('');

  const createFromModal = () => {
    const name = newName().trim();
    // Offline keeps the form as typed, for when the connection is back.
    if (!name || refusedOffline()) return;
    const teamId = createTeamId() || null;
    sync.addBoard(name, newDescription().trim(), teamId);
    setNewName('');
    setNewDescription('');
    setCreateTeamId('');
    setShowNewBoard(false);
  };

  // Store-first (#134, fourth slice): the board rows resolve through the
  // entity store's selectors (dashboard-sync's allBoards), with the
  // view's provisional (temp-id) rows as the in-flight-create fallback.
  const allBoards = sync.allBoards;
  /** The workspace's creation policy decides who sees the button —
   *  owners/admins always; team admins and members per the setting. */
  const currentWs = () => workspaces().find((w) => w.current);
  const canCreateBoard = () => {
    const ws = currentWs();
    if (!ws) return false;
    if (ws.role === 'owner' || ws.role === 'admin') return true;
    if (ws.board_creation === 'everyone') return true;
    return ws.board_creation === 'team_admins' && ws.team_admin_of.length > 0;
  };
  /** Team admins create FOR one of their teams (the board gets access). */
  const [createTeamId, setCreateTeamId] = createSignal<string>('');
  const myTeams = () => currentWs()?.team_admin_of ?? [];
  const boards = () => {
    const q = query().trim().toLowerCase();
    const current = currentWorkspaceId();
    const inWorkspace = allBoards().filter((board) => board.workspace_id === current);
    if (!q) return inWorkspace;
    return inWorkspace.filter(
      (board) =>
        board.name.toLowerCase().includes(q) || (board.description ?? '').toLowerCase().includes(q),
    );
  };
  // Dev-only introspection hook (e2e suites + browser debugging).
  (globalThis as Record<string, unknown>).__orbit = {
    engine: sync.engine,
    boardsLive: sync.boardsLive,
    boards,
  };

  // The empty state's telemetry (#234): the gate above means it can only
  // paint on a resolved stream, so every capture marks a genuinely empty
  // workspace — the create-first-board activation moment. The memo's
  // equality holds the event to one capture per show (the effect's apply
  // re-runs only when the boolean actually flips).
  const emptyShown = createMemo(() => engine.resolved() && boards().length === 0);
  createEffect(
    () => emptyShown(),
    (shown) => {
      if (shown) captureDashboardEmptyShown();
    },
  );

  const [confirmingDelete, setConfirmingDelete] = createSignal<string | null>(null);
  const retireBoard = (boardId: string) => {
    setConfirmingDelete(null);
    sync.retireBoard(boardId);
  };

  return (
    <div class="mt-8 space-y-10">
      {/* The membership guard rides the v1 watch flag-off (the gate
          lands with the lazy rt decision, card #292); flag-on the
          dashboard's rt source answers MY membership changes from the
          personal topic — the watch's channel would be a second
          producer for the same journey. */}
      <Show when={sync.watchGate()}>
        <MembershipWatch />
      </Show>
      <PasskeyPrompt profile={props.profile} />

      <Show when={workspaces().length > 0} fallback={<CreateWorkspaceCard />}>
        <Show when={currentWorkspaceId()} fallback={<WorkspacePickerCard />}>
          <div class="flex gap-2">
            <input
              type="search"
              placeholder="Search boards…"
              class="flex-1"
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
            <a
              href="/search"
              class="shrink-0 rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-600 hover:border-indigo-400 hover:text-indigo-600 dark:border-neutral-700 dark:text-neutral-300 dark:hover:border-indigo-600"
            >
              🔍 Search cards
            </a>
            <Show when={canCreateBoard()}>
              <button
                type="button"
                class="shrink-0 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
                disabled={offline()}
                title={offline() ? 'You’re offline: a new board needs a connection' : undefined}
                onClick={() => setShowNewBoard(true)}
              >
                + New board
              </button>
            </Show>
          </div>

          <OfflineNote label="You’re offline: your boards are here to read" />

          <Show when={showNewBoard()}>
            <NewBoardModal
              name={newName}
              description={newDescription}
              teamId={createTeamId}
              onName={setNewName}
              onDescription={setNewDescription}
              onTeamId={setCreateTeamId}
              myTeams={myTeams}
              showTeamPicker={
                myTeams().length > 0 &&
                currentWs()?.role !== 'owner' &&
                currentWs()?.role !== 'admin'
              }
              onClose={() => setShowNewBoard(false)}
              onSubmit={createFromModal}
            />
          </Show>

          <BoardsMasonry
            workspaceName={() => workspaces().find((w) => w.current)?.name ?? 'Workspace'}
            syncing={() =>
              engine.failed().length > 0 || engine.ops().some((op) => op.status === 'inFlight')
            }
            resolved={() => engine.resolved()}
            boards={boards}
            isTemp={(boardId) => engine.isTemp(boardId)}
            access={(boardId) => engine.view().access[boardId]}
            members={sync.wsMembers}
            canRetire={(board) =>
              !offline() &&
              (board.created_by ===
                entities.personIdOf(board.workspace_id ?? '', sync.me()?.id ?? '') ||
                workspaces().find((w) => w.current)?.role === 'owner' ||
                workspaces().find((w) => w.current)?.role === 'admin')
            }
            confirmingId={confirmingDelete}
            onAskRetire={(boardId) => setConfirmingDelete(boardId)}
            onRetire={retireBoard}
          />

          {/* Failure toasts (#121) — the shared surface: each names what
              didn't happen and offers Retry only when it can help (an
              unknown failure or a retryable code; a refusal the server
              will repeat only offers dismiss). The tray in the header
              keeps them listed across navigation. */}
          <FailureToasts
            failures={engine.failed()}
            kept={true}
            onRetry={engine.retry}
            onDismiss={engine.dismiss}
          />
        </Show>
      </Show>
    </div>
  );
}

export default function Home() {
  const me = createMemo(() => getMe());

  return (
    <main class="mx-auto max-w-4xl px-4 py-10">
      <SeoHead title={brand.name} description={brand.tagline} path="/" />
      {/* A compile-time constant, not user input — the lint rule targets
          unsanitized data. */}
      {/* eslint-disable-next-line solid/no-innerhtml */}
      <script type="application/ld+json" innerHTML={landingJsonLd()} />
      <h1 class="text-2xl font-semibold tracking-tight">{brand.name}</h1>
      <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">{brand.tagline}</p>

      <Show
        when={me()}
        fallback={
          // Offline, "no session" may be the network's word, not the
          // server's — the gate shows the offline page instead.
          <OfflineFallback>
            <p class="mt-8 text-sm text-neutral-500 dark:text-neutral-400">
              <a href="/sign-in" class="font-medium text-indigo-600 underline dark:text-indigo-400">
                Sign in
              </a>{' '}
              with a passkey or a one-time email link to get started.
            </p>
          </OfflineFallback>
        }
      >
        {(profile) => <BoardsDashboard profile={profile} />}
      </Show>
    </main>
  );
}
