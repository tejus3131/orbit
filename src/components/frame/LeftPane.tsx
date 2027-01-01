// The left pane: places you go to (journeys: Where things live). The address
// decides which one you get — your account under /home, otherwise the
// workspace of what is shown (ADR-0036).
import { useLocation } from '@solidjs/router';
import { For, Loading, Show, createSignal, lazy } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { inboxRows } from '../../lib/inbox-rows';
import { isRowSeen } from '../../lib/inbox-seen';
import { ACCOUNT_SECTION_LABELS } from './account-sections';
import {
  ACCOUNT_SECTIONS,
  HOME,
  accountPath,
  boardPath,
  peoplePath,
  settingsPath,
  tagsPath,
  workspacePath,
} from '../../lib/nav/addresses';
import { carryPanel } from '../../lib/nav/panel';
import { notificationHref, isChatRow, hrefToPath } from '../../lib/notification-place';
import { useOffline } from '../../lib/use-offline';
import type { MyWorkspace } from '../../lib/workspaces';
import { mayCreateBoard } from '../../lib/workspaces/rights';
import { LazyPanel } from '../LazyPanel';
import { IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { UserMenu } from '../UserMenu';
import { WorkspaceSwitcher } from '../WorkspaceSwitcher';
import { useBoards } from './boards-context';
import { NavItem } from './NavItem';

const NewWorkspace = lazy(() => import('./NewWorkspace'));
const ConversationLists = lazy(() => import('../conversations/ConversationLists'));

const SECTION = 'px-orb-2 pt-orb-4 pb-orb-1 text-orb-xs font-medium text-orb-text-3';
const ACTION =
  'flex min-h-8 w-full items-center gap-orb-2 rounded-orb-sm border-l-2 border-transparent px-orb-2 text-left text-orb-md text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text disabled:opacity-50 pointer-coarse:min-h-11';

function AccountPane(props: { workspaces: () => MyWorkspace[] }) {
  const boards = useBoards();
  const offline = useOffline();
  const [creating, setCreating] = createSignal(false);

  /** Unread bell items by the workspace of the board they concern. */
  const unread = (workspaceId: string) => {
    const mine = new Set(
      (boards()?.allBoards() ?? [])
        .filter((board) => board.workspace_id === workspaceId)
        .map((board) => board.id),
    );
    return inboxRows().filter(
      (row) => row.board_id && mine.has(row.board_id) && !isRowSeen(row) && !isChatRow(row),
    ).length;
  };
  const invites = () =>
    inboxRows().filter((row) => row.kind === 'invite' && row.invite_status === 'pending');

  return (
    <>
      <ul>
        <NavItem href={HOME} icon="house" label="Home" />
      </ul>
      <p class={SECTION}>Workspaces</p>
      <ul>
        <For each={props.workspaces()}>
          {(workspace) => (
            <NavItem
              href={workspacePath(workspace.id)}
              icon="kanban"
              label={workspace.name}
              count={unread(workspace.id)}
            />
          )}
        </For>
        <li>
          <button
            type="button"
            class={ACTION}
            disabled={offline()}
            title={offline() ? 'Creating a workspace needs a connection' : undefined}
            onClick={() => setCreating(true)}
          >
            <Icon name="plus" />
            New workspace
          </button>
        </li>
      </ul>
      <Show when={invites().length > 0}>
        <p class={SECTION}>Invites</p>
        <ul>
          <For each={invites()}>
            {(row) => (
              <NavItem
                href={hrefToPath(notificationHref(row))}
                icon="paper-plane-tilt"
                label={`From ${row.actor_name ?? 'a teammate'}`}
              />
            )}
          </For>
        </ul>
      </Show>
      <p class={SECTION}>Account</p>
      <ul>
        <For each={ACCOUNT_SECTIONS}>
          {(section) => (
            <NavItem
              href={accountPath(section)}
              icon={ACCOUNT_SECTION_LABELS[section].icon}
              label={ACCOUNT_SECTION_LABELS[section].label}
            />
          )}
        </For>
      </ul>
      <Show when={creating()}>
        <LazyPanel name="new-workspace" route="app" what="this" onFail={() => setCreating(false)}>
          <NewWorkspace onClose={() => setCreating(false)} />
        </LazyPanel>
      </Show>
    </>
  );
}

function WorkspacePane(props: {
  me: () => MeProfile | null;
  workspaceId: () => string | null;
  workspaces: () => MyWorkspace[];
}) {
  const boards = useBoards();
  const location = useLocation();
  const workspace = () => props.workspaces().find((w) => w.id === props.workspaceId());
  const list = () =>
    (boards()?.allBoards() ?? [])
      // A board still being created has no address yet.
      .filter(
        (board) => board.workspace_id === props.workspaceId() && !boards()!.engine.isTemp(board.id),
      )
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <ul>
        <NavItem href={HOME} icon="caret-left" label="Home" match="" />
      </ul>
      <div class="py-orb-2">
        <WorkspaceSwitcher me={props.me} />
      </div>
      <Show when={props.workspaceId()}>
        {(id) => (
          <>
            <ul>
              <NavItem href={workspacePath(id())} icon="house" label="Overview" />
            </ul>
            <p class={SECTION}>Boards</p>
            <ul>
              <For each={list()}>
                {(board) => (
                  <NavItem
                    href={carryPanel(boardPath(board.id, id()), location.pathname, location.search)}
                    match={boardPath(board.id, id())}
                    icon="kanban"
                    label={board.name}
                  />
                )}
              </For>
              <Show when={mayCreateBoard(workspace())}>
                <li>
                  <a href={`${workspacePath(id())}?new=board`} class={ACTION}>
                    <Icon name="plus" />
                    New board
                  </a>
                </li>
              </Show>
            </ul>
            <LazyPanel name="conversation-lists" route="app">
              <ConversationLists workspaceId={id()} />
            </LazyPanel>
            <p class={SECTION}>Workspace</p>
            <ul>
              <NavItem href={peoplePath(id())} icon="users" label="People" />
              <NavItem href={tagsPath(id())} icon="tag" label="Tags" />
              <NavItem href={settingsPath(id())} icon="gear" label="Settings" />
            </ul>
          </>
        )}
      </Show>
    </>
  );
}

export function LeftPane(props: {
  me: () => MeProfile | null;
  account: () => boolean;
  workspaceId: () => string | null;
  workspaces: () => MyWorkspace[];
  onCollapse: () => void;
}) {
  return (
    <nav class="relative orb-left border-r border-orb-line bg-orb-bg-1" aria-label="Main">
      {/* Beside the first row, which is always the short "Home". */}
      <span class="absolute top-orb-2 right-orb-2 z-10">
        <IconButton
          data-left-button
          size="sm"
          icon="sidebar-simple"
          label="Collapse the left pane"
          title="Collapse the left pane  ["
          onClick={() => props.onCollapse()}
        />
      </span>
      <div class="min-h-0 flex-1 overflow-y-auto p-orb-2" data-scroll-area="left">
        <Loading fallback={<p class={`${SECTION} orb-wait`}>Loading…</p>}>
          <Show
            when={props.me()}
            fallback={
              <ul>
                <NavItem href="/auth" icon="user" label="Sign in" />
              </ul>
            }
          >
            <Show
              when={props.account()}
              fallback={
                <WorkspacePane
                  me={props.me}
                  workspaceId={props.workspaceId}
                  workspaces={props.workspaces}
                />
              }
            >
              <AccountPane workspaces={props.workspaces} />
            </Show>
          </Show>
        </Loading>
      </div>
      <Loading fallback={<span />}>
        <Show when={props.me()}>
          {(profile) => (
            <div class="flex items-center gap-orb-2 border-t border-orb-line p-orb-2">
              <UserMenu profile={profile} up />
              <span class="min-w-0 flex-1 truncate text-orb-md">
                {profile().display_name || profile().email}
              </span>
            </div>
          )}
        </Show>
      </Loading>
    </nav>
  );
}
