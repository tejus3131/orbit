// The boards this team can reach and at what level. Access is changed from
// each board's settings.
import { For, Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { EmptyState } from '../ui/States';
import { Surface } from '../ui/Surface';
import { FOCUS } from '../ui/styles';
import { boardPath } from '../../lib/nav/addresses';

export function TeamBoardAccess(props: {
  workspaceId: string;
  boards: { boardId: string; boardName: string; access: 'edit' | 'view' }[];
}) {
  return (
    <PanelBoundary name="board-access" route="team">
      <Show
        when={props.boards.length > 0}
        fallback={
          <EmptyState
            icon="kanban"
            title="No boards yet"
            body="Give this team access from a board's settings, under Team access."
          />
        }
      >
        <Surface>
          <ul class="divide-y divide-orb-line">
            <For each={props.boards}>
              {(grant) => (
                <li class="flex items-center justify-between gap-orb-3 pr-orb-4 hover:bg-orb-bg-2">
                  <a
                    href={boardPath(grant.boardId, props.workspaceId)}
                    class={['min-w-0 flex-1 truncate px-orb-4 py-orb-3 font-medium', FOCUS]}
                  >
                    {grant.boardName}
                  </a>
                  <span class="text-orb-sm text-orb-text-2">
                    {grant.access === 'edit' ? 'Can edit' : 'Can view'}
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Surface>
      </Show>
    </PanelBoundary>
  );
}
