// The left pane: places you go to (ADR-0055). On top Home and the workspaces;
// below, what is in the one that is open. You are at the bottom.
import { useLocation, useNavigate } from '@solidjs/router';
import { For, Loading, Show, lazy } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { inboxRows } from '../../lib/inbox-rows';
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
import { notificationHref, hrefToPath } from '../../lib/notification-place';
import type { MyWorkspace } from '../../lib/workspaces';
import { mayCreateBoard } from '../../lib/workspaces/rights';
import { LazyPanel } from '../LazyPanel';
import { IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Popover';
import { UserMenu } from '../UserMenu';
import { useBoards } from './boards-context';
import { NavItem } from './NavItem';
import { SectionHead } from './SectionHead';
import { WorkspaceSquares } from './WorkspaceSquares';

const ConversationLists = lazy(() => import('../conversations/ConversationLists'));
const RecentBoards = lazy(() => import('./RecentBoards'));

function HomePane(props: { workspaceId: () => string | null }) {
  const location = useLocation();
  const invites = () =>
    inboxRows().filter((row) => row.kind === 'invite' && row.invite_status === 'pending');
  return (
    <>
      <Show when={location.pathname.startsWith(`${HOME}/`)}>
        <SectionHead title="Account" />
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
      </Show>
      <Show when={invites().length > 0}>
        <SectionHead title="Invites" />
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
      <Show when={props.workspaceId()}>
        {(id) => (
          <LazyPanel name="conversation-lists" route="app">
            <ConversationLists workspaceId={id()} everywhere />
          </LazyPanel>
        )}
      </Show>
      <LazyPanel name="recent-boards" route="app">
        <RecentBoards />
      </LazyPanel>
    </>
  );
}

function WorkspacePane(props: {
  workspaceId: () => string | null;
  workspaces: () => MyWorkspace[];
}) {
  const boards = useBoards();
  const location = useLocation();
  const navigate = useNavigate();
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
    <Show when={props.workspaceId()}>
      {(id) => (
        <>
          <div class="flex items-center justify-between gap-orb-2 pt-orb-2" data-menu-row>
            <p class="min-w-0 truncate px-orb-2 text-orb-md font-semibold">{workspace()?.name}</p>
            <Menu
              variant="ghost"
              size="sm"
              label="People, tags and settings"
              button={<Icon name="gear" />}
              items={[
                {
                  label: 'People',
                  icon: 'users',
                  href: peoplePath(id()),
                  onSelect: () => navigate(peoplePath(id())),
                },
                {
                  label: 'Tags',
                  icon: 'tag',
                  href: tagsPath(id()),
                  onSelect: () => navigate(tagsPath(id())),
                },
                {
                  label: 'Settings',
                  icon: 'gear',
                  href: settingsPath(id()),
                  onSelect: () => navigate(settingsPath(id())),
                },
              ]}
            />
          </div>
          <SectionHead
            title="Boards"
            add={mayCreateBoard(workspace()) ? 'New board' : undefined}
            onAdd={() => navigate(`${workspacePath(id())}?new=board`)}
          />
          <ul aria-label="Boards">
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
          </ul>
          <LazyPanel name="conversation-lists" route="app">
            <ConversationLists workspaceId={id()} />
          </LazyPanel>
        </>
      )}
    </Show>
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
      <div class="flex items-start justify-between gap-orb-1 p-orb-2">
        <Loading fallback={<span />}>
          <Show
            when={props.me()}
            fallback={
              <ul>
                <NavItem href="/auth" icon="user" label="Sign in" />
              </ul>
            }
          >
            <WorkspaceSquares
              current={() => (props.account() ? null : props.workspaceId())}
              workspaces={props.workspaces}
            />
          </Show>
        </Loading>
        <IconButton
          data-left-button
          size="sm"
          icon="sidebar-simple"
          label="Collapse the left pane"
          title="Collapse the left pane  ["
          onClick={() => props.onCollapse()}
        />
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto p-orb-2 pt-0" data-scroll-area="left">
        <Loading fallback={<p class="orb-wait px-orb-2 text-orb-xs text-orb-text-3">Loading…</p>}>
          <Show when={props.me()}>
            <Show
              when={props.account()}
              fallback={
                <WorkspacePane workspaceId={props.workspaceId} workspaces={props.workspaces} />
              }
            >
              <HomePane workspaceId={props.workspaceId} />
            </Show>
          </Show>
        </Loading>
      </div>
      <Loading fallback={<span />}>
        <Show when={props.me()}>
          {(profile) => (
            <div class="border-t border-orb-line p-orb-2">
              <UserMenu profile={profile} />
            </div>
          )}
        </Show>
      </Loading>
    </nav>
  );
}
