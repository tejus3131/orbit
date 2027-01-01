// The top bar: across the whole window, over the left pane. The mark and back at
// the left, search, the bell and you at the right, in the same place on every
// page (ADR-0061).
import { useLocation, useNavigate } from '@solidjs/router';
import { For, Loading, Show, createEffect, createSignal } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { isMac, keyLabel } from '../../lib/commands/shortcuts';
import { crumbsOf } from '../../lib/nav/crumbs';
import { calls, conversations } from '../../lib/conversations/store';
import { canGoBack } from '../../lib/nav/history';
import { boardIn } from '../../lib/nav/panel';
import { pageName } from '../../lib/nav/page-name';
import { canShare, copyShareLink } from '../../lib/nav/share-link';
import { parentOf } from '../../lib/nav/up';
import { NotificationBell } from '../NotificationBell';
import { UserMenu } from '../UserMenu';
import { ActivityMark } from './ActivityMark';
import { useBoards } from './boards-context';
import { OpFailuresTray } from '../OpFailuresTray';
import { IconButton, buttonClass } from '../ui/Button';
import { Icon } from '../ui/Icon';

export function TopBar(props: {
  me: () => MeProfile | null;
  /** The left pane belongs to this page, beside it or behind the button. */
  pane: () => boolean;
  workspaceId: () => string | null;
  workspaceName: () => string | null;
  onSearch: () => void;
  onToggleLeft: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  // History is the browser's, not the server's: filled in after mount.
  const [behind, setBehind] = createSignal(false);
  const [hint, setHint] = createSignal('');
  createEffect(
    () => location.pathname + location.search,
    () => {
      setBehind(canGoBack());
      setHint(keyLabel('mod+k', isMac()));
    },
  );
  const boards = useBoards();
  const crumbs = () => {
    const board = boardIn(location.pathname);
    return crumbsOf(location.pathname, {
      workspace: props.workspaceName(),
      board:
        boards()
          ?.allBoards()
          .find((entry) => entry.id === board)?.name ?? null,
      page: pageName(location.pathname.split('/').at(-1)),
    });
  };
  const parent = () => parentOf(location.pathname, location.search, props.workspaceId());
  const back = () => {
    if (canGoBack()) window.history.back();
    else navigate(parent() ?? '/home');
  };

  return (
    <header class="flex h-12 shrink-0 items-center border-b border-orb-line bg-orb-bg px-orb-2 max-[599px]:px-orb-1 min-[600px]:gap-orb-1">
      {/* As wide as the left pane, so the trail starts where the page does. */}
      <div
        class={[
          'flex shrink-0 items-center min-[600px]:gap-orb-1',
          { 'min-[840px]:w-59': props.pane() },
        ]}
      >
        <ActivityMark />
        <IconButton
          icon="caret-left"
          label="Back"
          disabled={!(behind() || parent())}
          onClick={back}
        />
        <span class="hidden min-[600px]:contents">
          <IconButton icon="caret-right" label="Forward" onClick={() => window.history.forward()} />
        </span>
        {/* One place, two names: app.css shows the one that is true. */}
        <Show when={props.pane()}>
          <span class="relative min-[840px]:ml-auto">
            <span class="orb-close-left">
              <IconButton
                data-left-button
                icon="sidebar-simple"
                label="Collapse the left pane"
                title="Collapse the left pane  ["
                onClick={() => props.onToggleLeft()}
              />
            </span>
            <span class="orb-open-left">
              <IconButton
                data-left-button
                icon="sidebar-simple"
                label="Open the left pane"
                title="Open the left pane  ["
                onClick={() => props.onToggleLeft()}
              />
              <Show when={(conversations() ?? []).some(calls)}>
                <span class="pointer-events-none absolute top-1 right-1 size-2 rounded-orb-full bg-orb-accent-strong">
                  <span class="sr-only">New messages</span>
                </span>
              </Show>
            </span>
          </span>
        </Show>
      </div>
      <nav aria-label="You are here" class="min-w-0 flex-1">
        <ol class="flex items-center gap-orb-1 text-orb-md text-orb-text-3">
          <For each={crumbs()}>
            {(crumb, index) => (
              <li
                class={[
                  'flex min-w-0 items-center gap-orb-1',
                  { 'max-[599px]:hidden': index() < crumbs().length - 1 },
                ]}
              >
                <Show when={index() > 0}>
                  <span aria-hidden="true" class="max-[599px]:hidden">
                    /
                  </span>
                </Show>
                <Show
                  when={crumb.href}
                  fallback={
                    <span aria-current="page" class="truncate font-medium text-orb-text">
                      {crumb.label}
                    </span>
                  }
                >
                  {(href) => (
                    <a href={href()} class="truncate hover:text-orb-text">
                      {crumb.label}
                    </a>
                  )}
                </Show>
              </li>
            )}
          </For>
        </ol>
      </nav>
      {/* A phone keeps the room for the name; search has it as an action. */}
      <span class="hidden min-[600px]:contents">
        <Show when={canShare(location.pathname, location.search)}>
          <IconButton
            icon="link"
            label="Copy a link to this page"
            title="Copy a link to this page"
            onClick={() => void copyShareLink(location.pathname, location.search)}
          />
        </Show>
      </span>
      <button
        type="button"
        class="flex min-h-8 items-center gap-orb-2 rounded-orb-sm border border-orb-line-2 bg-orb-surface px-orb-2 text-orb-md text-orb-text-3 hover:text-orb-text max-[599px]:w-11 max-[599px]:justify-center max-[599px]:border-transparent max-[599px]:bg-transparent max-[599px]:text-orb-text-2 min-[600px]:w-64 pointer-coarse:min-h-11"
        onClick={() => props.onSearch()}
      >
        <Icon name="magnifying-glass" />
        <span class="flex-1 text-left max-[599px]:sr-only">Search or jump…</span>
        <kbd class="text-orb-xs pointer-coarse:hidden max-[599px]:hidden">{hint()}</kbd>
      </button>
      {/* Its room is kept, so the search box never moves. */}
      <Loading fallback={<span class="w-20 shrink-0" />}>
        <Show
          when={props.me()}
          fallback={
            <a href="/auth" class={buttonClass('secondary', 'sm')}>
              Sign in
            </a>
          }
        >
          {(profile) => (
            <>
              <OpFailuresTray />
              <NotificationBell />
              <UserMenu profile={profile} />
            </>
          )}
        </Show>
      </Loading>
    </header>
  );
}
