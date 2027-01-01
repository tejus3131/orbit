// The app frame (ADR-0036): left pane, top bar, middle and right panel for
// every signed-in page. It sits above the router outlet and does not remount
// while you move, so only the middle redraws.
import { revalidate, useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import {
  Errored,
  Loading,
  Show,
  createEffect,
  createMemo,
  createSignal,
  flush,
  lazy,
  onSettled,
} from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { isAuthRequired } from '../../lib/auth-required';
import { boardIn, panelOf } from '../../lib/nav/panel';
import { loadPlaces } from '../../lib/nav/places';
import { keepAboveKeyboard } from '../../lib/keyboard-room';
import { installViewMemory } from '../../lib/nav/view-memory';
import { dismissToast, toast } from '../../lib/toasts';
import { getMyWorkspaces, switchWorkspaceOrdered, type MyWorkspace } from '../../lib/workspaces';
import type { DashboardSync } from '../dashboard/dashboard-sync';
import { ConfirmHost } from '../ConfirmHost';
import { LazyPanel } from '../LazyPanel';
import { ToastRegion } from '../ui/Toast';
import { BoardsContext } from './boards-context';
import { createFrameCommands } from './create-frame-commands';
import { LeftPane } from './LeftPane';
import { installPaneSwipe } from './pane-swipe';
import { TopBar } from './TopBar';

const ConversationsHost = lazy(() => import('../conversations/ConversationsHost'));
const HoverHost = lazy(() => import('../hover/HoverHost'));
const AppMenu = lazy(() => import('./AppMenu'));
const BoardsHost = lazy(() => import('./BoardsHost'));
const CommandPalette = lazy(() => import('./CommandPalette'));
const ShortcutsSheet = lazy(() => import('./ShortcutsSheet'));
const ForeignPanel = lazy(() => import('./ForeignPanel'));

const LEFT_KEY = 'orb-left-hidden';

export default function Frame(props: { me: () => MeProfile | null; children: JSX.Element }) {
  const location = useLocation();
  // Signed out there is nothing to list; a dead session answers quietly
  // here while the page's own read carries the person to sign-in.
  const workspaces = createMemo<MyWorkspace[]>(() => {
    if (!props.me()) return [];
    return getMyWorkspaces();
  });
  const pathWorkspace = () => location.pathname.match(/^\/w\/([^/]+)/)?.[1] ?? null;
  /** Only a workspace has one (ADR-0060). */
  const hasPane = () => pathWorkspace() !== null;
  const workspaceId = () =>
    pathWorkspace() ?? (workspaces().find((w) => w.current) ?? workspaces()[0])?.id ?? null;
  // For the hover cards: the workspaces may still be on their way.
  const shownWorkspace = () => {
    try {
      return workspaceId();
    } catch {
      return null;
    }
  };
  // Read from the start: `/open` goes on to Home while the page still wakes up, and
  // stayed on "Opening…" when nothing had asked for the list by then. Caught, it
  // is not read again, so the trail itself reads `workspaceName`.
  const workspaceNow = () => {
    try {
      return workspaceName();
    } catch {
      return null;
    }
  };
  const workspaceName = () => workspaces().find((w) => w.id === workspaceId())?.name ?? null;
  // The address decides the workspace: going to one makes it the current one
  // for everything workspace-scoped. Keyed on the address alone, so making a
  // workspace elsewhere is never undone by the page you are leaving. A memo,
  // so a re-read of the list never counts as going there again.
  const asked = createMemo(() => {
    const id = pathWorkspace();
    return id && workspaces().some((w) => w.id === id) ? id : null;
  });
  createEffect(
    () => asked(),
    (id) => {
      if (!id) return;
      void switchWorkspaceOrdered(id)
        .then((outcome) => {
          // 'current' changed nothing: re-reading for it would never settle.
          if (outcome !== 'switched') return;
          revalidate('workspaces');
          revalidate('boards');
        })
        .catch(() => {
          // Offline: the address still decides what the page shows.
        });
    },
  );

  const [boards, setBoards] = createSignal<DashboardSync | null>(null);
  const [mounted, setMounted] = createSignal(false);
  const [over, setOver] = createSignal(false);
  const [palette, setPalette] = createSignal(false);
  const [shortcuts, setShortcuts] = createSignal(false);

  let frame!: HTMLDivElement;
  const setPaneOver = (open: boolean) => {
    setOver(open);
    flush();
  };

  /** Too narrow for the pane beside the page: it opens over it, for now. */
  const covers = () =>
    window.matchMedia('(max-width: 839px)').matches ||
    (window.matchMedia('(max-width: 1199px)').matches && !!document.querySelector('.orb-panel'));
  // Whether the pane is hidden lives on <html>: the pre-paint script puts it
  // back on every load, so the page never opens with the pane and drops it.
  const toggleLeft = () => {
    if (!hasPane()) return;
    const root = document.documentElement;
    const button = document.activeElement?.closest('[data-left-button]');
    if (over() || covers()) setOver((open) => !open);
    else {
      const hide = root.dataset.left !== 'hidden';
      if (hide) root.dataset.left = 'hidden';
      else delete root.dataset.left;
      try {
        localStorage.setItem(LEFT_KEY, hide ? '1' : '');
      } catch {
        // blocked storage: lasts this visit
      }
    }
    if (!button) return;
    // The pressed button went with its pane: focus goes to its counterpart.
    flush();
    [...document.querySelectorAll<HTMLElement>('[data-left-button]')]
      .find((other) => other !== button && other.offsetParent !== null)
      ?.focus();
  };

  createFrameCommands({
    workspaceId,
    workspaces,
    // The same keys close it again.
    openPalette: () => setPalette((open) => !open),
    openShortcuts: () => setShortcuts(true),
    toggleLeft,
    openYou: () => document.querySelector<HTMLButtonElement>('[data-you-menu]')?.click(),
  });

  onSettled(() => {
    setMounted(true);
    void loadPlaces();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOver(false);
    };
    document.addEventListener('keydown', onKey);
    const forget = installViewMemory();
    const unfit = keepAboveKeyboard();
    const unswipe = installPaneSwipe(frame, { here: hasPane, open: over, set: setPaneOver });
    return () => {
      unfit();
      unswipe();
      document.removeEventListener('keydown', onKey);
      forget();
    };
  });
  // Going somewhere closes the pane that was opened over the page.
  createEffect(
    () => location.pathname + location.search,
    () => {
      setOver(false);
    },
  );
  /** The board of a panel that is not the page in the middle. */
  const foreign = () => {
    const panel = panelOf(location.pathname, location.search);
    if (!panel || boardIn(location.pathname) === panel.boardId) return null;
    return panel.boardId;
  };

  return (
    <BoardsContext value={boards}>
      <div
        ref={frame}
        class="orb-frame bg-orb-bg text-orb-text"
        data-left-over={over() ? 'true' : 'false'}
      >
        <TopBar
          me={props.me}
          pane={hasPane}
          workspaceName={workspaceName}
          workspaceNow={workspaceNow}
          onSearch={() => setPalette(true)}
          onToggleLeft={toggleLeft}
        />
        <div class="orb-body">
          <Show when={over()}>
            <div class="fixed inset-0 top-12 z-40 bg-black/20" onClick={() => setOver(false)} />
          </Show>
          <Show when={hasPane()}>
            <Loading fallback={<nav class="orb-left border-r border-orb-line bg-orb-bg-1" />}>
              <Errored
                fallback={(error) => {
                  if (!isAuthRequired(error())) throw error();
                  return <nav class="orb-left border-r border-orb-line bg-orb-bg-1" />;
                }}
              >
                <LeftPane me={props.me} workspaceId={workspaceId} workspaces={workspaces} />
              </Errored>
            </Loading>
          </Show>
          <div class="orb-content">
            {props.children}
            <Show when={mounted() && foreign()} keyed>
              {(boardId) => (
                <LazyPanel name="foreign-panel" route="app" what="this card">
                  <ForeignPanel boardId={boardId} />
                </LazyPanel>
              )}
            </Show>
          </div>
        </div>
      </div>
      <Show when={mounted() && props.me()}>
        <LazyPanel name="boards" route="app">
          <BoardsHost onReady={setBoards} />
        </LazyPanel>
        <LazyPanel name="conversations" route="app">
          <ConversationsHost me={props.me} workspaces={workspaces} />
        </LazyPanel>
        <LazyPanel name="hover-card" route="app">
          <HoverHost me={props.me} workspaceId={shownWorkspace} />
        </LazyPanel>
        <LazyPanel name="pointer-menu" route="app">
          <AppMenu />
        </LazyPanel>
      </Show>
      <Show when={palette()}>
        <LazyPanel name="palette" route="app" what="search" onFail={() => setPalette(false)}>
          <CommandPalette workspaceId={workspaceId} onClose={() => setPalette(false)} />
        </LazyPanel>
      </Show>
      <Show when={shortcuts()}>
        <LazyPanel
          name="shortcuts"
          route="app"
          what="the shortcuts"
          onFail={() => setShortcuts(false)}
        >
          <ShortcutsSheet onClose={() => setShortcuts(false)} />
        </LazyPanel>
      </Show>
      <ConfirmHost ready />
      <ToastRegion toast={toast()} onDismiss={dismissToast} />
    </BoardsContext>
  );
}
