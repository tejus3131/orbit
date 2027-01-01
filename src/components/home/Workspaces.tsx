// Your workspaces on Home, and a card to start one more.
import { For, Show, createSignal, lazy } from 'solid-js';

import { workspacePath } from '../../lib/nav/addresses';
import { useOffline } from '../../lib/use-offline';
import type { MyWorkspace } from '../../lib/workspaces';
import { LazyPanel } from '../LazyPanel';
import { useBoards } from '../frame/boards-context';
import { WorkspaceMark } from '../frame/WorkspaceMark';
import { useWorkspaceNews } from '../frame/workspace-news';
import { Icon } from '../ui/Icon';
import { FOCUS } from '../ui/styles';

const NewWorkspace = lazy(() => import('../frame/NewWorkspace'));

const CARD = `flex min-h-20 w-full items-center gap-orb-3 rounded-orb-md border p-orb-4 text-left text-orb-md ${FOCUS}`;

export function Workspaces(props: { workspaces: MyWorkspace[] }) {
  const boards = useBoards();
  const offline = useOffline();
  const asks = useWorkspaceNews();
  const [creating, setCreating] = createSignal(false);
  const size = (id: string) => {
    const count = boards()?.boardsOf(id).length ?? 0;
    // The list may still be on its way; the line keeps its room.
    if (count === 0) return '\u00a0';
    return count === 1 ? '1 board' : `${count} boards`;
  };
  return (
    <>
      <ul
        aria-label="Workspaces"
        class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-orb-4"
      >
        <For each={props.workspaces} keyed={(one) => one.id}>
          {(one) => (
            <li>
              <a
                href={workspacePath(one().id)}
                class={[CARD, 'border-orb-line bg-orb-surface hover:border-orb-line-2']}
              >
                <WorkspaceMark name={one().name} size="lg" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-semibold text-orb-text">{one().name}</span>
                  <span class="block text-orb-sm text-orb-text-2">{size(one().id)}</span>
                </span>
                <Show when={asks(one().id)}>
                  <span class="size-2.5 shrink-0 rounded-orb-full bg-orb-accent-strong">
                    <span class="sr-only">Something new</span>
                  </span>
                </Show>
              </a>
            </li>
          )}
        </For>
        <li>
          <button
            type="button"
            disabled={offline()}
            title={offline() ? 'Creating a workspace needs a connection' : undefined}
            class={[
              CARD,
              'border-dashed border-orb-line-2 text-orb-text-2 hover:bg-orb-bg-1 hover:text-orb-text disabled:opacity-50',
            ]}
            onClick={() => setCreating(true)}
          >
            <span class="flex size-10 shrink-0 items-center justify-center">
              <Icon name="plus" />
            </span>
            New workspace
          </button>
        </li>
      </ul>
      <Show when={creating()}>
        <LazyPanel name="new-workspace" route="home" what="this" onFail={() => setCreating(false)}>
          <NewWorkspace onClose={() => setCreating(false)} />
        </LazyPanel>
      </Show>
    </>
  );
}
