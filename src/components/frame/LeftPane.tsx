// The left pane: the workspace you are in, and its boards, channels and direct
// messages (ADR-0060). Outside a workspace there is no pane.
import { useLocation, useNavigate } from '@solidjs/router';
import { For, Loading, Show, lazy } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { boardPath, workspacePath } from '../../lib/nav/addresses';
import { carryPanel } from '../../lib/nav/panel';
import type { MyWorkspace } from '../../lib/workspaces';
import { mayCreateBoard } from '../../lib/workspaces/rights';
import { LazyPanel } from '../LazyPanel';
import { useBoards } from './boards-context';
import { NavItem } from './NavItem';
import { SectionHead } from './SectionHead';
import { WorkspaceMenu } from './WorkspaceMenu';

const ConversationLists = lazy(() => import('../conversations/ConversationLists'));

function WorkspacePane(props: {
  workspaceId: () => string | null;
  workspaces: () => MyWorkspace[];
}) {
  const boards = useBoards();
  const location = useLocation();
  const navigate = useNavigate();
  const workspace = () => props.workspaces().find((w) => w.id === props.workspaceId());
  const list = () =>
    (boards()?.boardsOf(props.workspaceId() ?? '') ?? [])
      // A board still being created has no address yet.
      .filter((board) => !boards()!.engine.isTemp(board.id))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Show when={props.workspaceId()}>
      {(id) => (
        <>
          <SectionHead
            title="Boards"
            href={workspacePath(id())}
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
  workspaceId: () => string | null;
  workspaces: () => MyWorkspace[];
}) {
  const current = () => props.workspaces().find((one) => one.id === props.workspaceId());
  return (
    <nav class="relative orb-left border-r border-orb-line bg-orb-bg-1" aria-label="Main">
      <div class="flex shrink-0 items-center p-orb-2 pb-0">
        <Loading fallback={<span />}>
          <Show when={props.me()}>
            <Show when={current()} fallback={<span />}>
              {(workspace) => <WorkspaceMenu current={workspace()} workspaces={props.workspaces} />}
            </Show>
          </Show>
        </Loading>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto p-orb-2 pt-0" data-scroll-area="left">
        <Loading fallback={<p class="orb-wait px-orb-2 text-orb-xs text-orb-text-3">Loading…</p>}>
          <Show when={props.me()}>
            <WorkspacePane workspaceId={props.workspaceId} workspaces={props.workspaces} />
          </Show>
        </Loading>
      </div>
    </nav>
  );
}
