// The top of the left pane: Home, every workspace, and a new one. A dot says
// that something in there asks for you.
import { useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { For, Show, createSignal, lazy } from 'solid-js';

import { calls, conversations } from '../../lib/conversations/store';
import { inboxRows } from '../../lib/inbox-rows';
import { isRowSeen } from '../../lib/inbox-seen';
import { HOME, workspacePath } from '../../lib/nav/addresses';
import { isChatRow } from '../../lib/notification-place';
import { useOffline } from '../../lib/use-offline';
import type { MyWorkspace } from '../../lib/workspaces';
import { LazyPanel } from '../LazyPanel';
import { Icon } from '../ui/Icon';
import { nameColor } from '../ui/name-color';
import { FOCUS } from '../ui/styles';
import { useBoards } from './boards-context';

const NewWorkspace = lazy(() => import('./NewWorkspace'));

const SQUARE = `relative flex size-8 items-center justify-center rounded-orb-md text-orb-sm font-semibold pointer-coarse:size-11 ${FOCUS}`;
const CHOSEN = 'outline-2 outline-offset-2 outline-orb-accent-strong';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0]!.toUpperCase())
    .join('');

function Square(props: {
  href: string;
  label: string;
  chosen: boolean;
  dot?: boolean;
  color?: string;
  children: JSX.Element;
}) {
  return (
    <li>
      <a
        href={props.href}
        aria-current={props.chosen ? 'true' : undefined}
        title={props.label}
        class={[
          SQUARE,
          props.chosen && CHOSEN,
          props.color ? 'text-orb-text' : 'text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text',
        ]}
        style={{ 'background-color': props.color }}
      >
        <span class="sr-only">
          {props.label}
          {props.dot ? ', something new' : ''}
        </span>
        {props.children}
        <Show when={props.dot}>
          <span class="absolute -top-1 -right-1 size-2.5 rounded-orb-full border-2 border-orb-bg-1 bg-orb-accent-strong" />
        </Show>
      </a>
    </li>
  );
}

export function WorkspaceSquares(props: {
  /** Which one is open; null for Home and the account. */
  current: () => string | null;
  workspaces: () => MyWorkspace[];
}) {
  const boards = useBoards();
  const offline = useOffline();
  const location = useLocation();
  const [creating, setCreating] = createSignal(false);
  /** A conversation, or a notification about one of its boards. */
  const asks = (workspaceId: string) => {
    if ((conversations() ?? []).some((one) => one.workspace_id === workspaceId && calls(one)))
      return true;
    const mine = new Set(
      (boards()?.allBoards() ?? [])
        .filter((board) => board.workspace_id === workspaceId)
        .map((board) => board.id),
    );
    return inboxRows().some(
      (row) => row.board_id && mine.has(row.board_id) && !isRowSeen(row) && !isChatRow(row),
    );
  };
  return (
    <>
      <ul aria-label="Home and workspaces" class="flex flex-wrap gap-orb-3 p-orb-1">
        <Square href={HOME} label="Home" chosen={location.pathname.startsWith(HOME)}>
          <Icon name="house" />
        </Square>
        <For each={props.workspaces()} keyed={(workspace) => workspace.id}>
          {(workspace) => (
            <Square
              href={workspacePath(workspace().id)}
              label={workspace().name}
              chosen={props.current() === workspace().id}
              dot={asks(workspace().id)}
              color={nameColor(workspace().name)}
            >
              <span aria-hidden="true">{initials(workspace().name)}</span>
            </Square>
          )}
        </For>
        <li>
          <button
            type="button"
            aria-label="New workspace"
            title={offline() ? 'Creating a workspace needs a connection' : 'New workspace'}
            disabled={offline()}
            class={[
              SQUARE,
              'text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text disabled:opacity-50',
            ]}
            onClick={() => setCreating(true)}
          >
            <Icon name="plus" />
          </button>
        </li>
      </ul>
      <Show when={creating()}>
        <LazyPanel name="new-workspace" route="app" what="this" onFail={() => setCreating(false)}>
          <NewWorkspace onClose={() => setCreating(false)} />
        </LazyPanel>
      </Show>
    </>
  );
}
