// The workspaces on the account's Home, with the quick way to a new board.
// The left pane lists them too, but a phone keeps it shut.
import { For, Show } from 'solid-js';

import { workspacePath } from '../../lib/nav/addresses';
import { useOffline } from '../../lib/use-offline';
import { mayCreateBoard } from '../../lib/workspaces/rights';
import { FOCUS } from '../ui/styles';
import type { DashboardSync } from '../dashboard/dashboard-sync';
import { Block, LIST, ROW } from './Block';

export function WorkspaceList(props: { workspaces: ReturnType<DashboardSync['workspaces']> }) {
  const offline = useOffline();
  return (
    <Show when={props.workspaces.length > 0}>
      <Block title="Workspaces">
        <ul class={LIST}>
          <For each={props.workspaces}>
            {(workspace) => (
              <li class="flex items-center">
                <a href={workspacePath(workspace.id)} class={[ROW, 'min-w-0 flex-1', FOCUS]}>
                  <span class="truncate font-medium">{workspace.name}</span>
                </a>
                <Show when={!offline() && mayCreateBoard(workspace)}>
                  <a
                    href={`${workspacePath(workspace.id)}?new=board`}
                    aria-label={`New board in ${workspace.name}`}
                    class={[
                      'mr-orb-2 shrink-0 rounded-orb-sm px-orb-2 py-orb-1 text-orb-sm text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text pointer-coarse:min-h-11 pointer-coarse:content-center',
                      FOCUS,
                    ]}
                  >
                    New board
                  </a>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Block>
    </Show>
  );
}
