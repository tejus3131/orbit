// One row per card, each a link to the card's canonical address.
import { For, Show } from 'solid-js';

import type { SearchHit } from '../../lib/boards';
import { boardPath } from '../../lib/nav/addresses';
import type { WorkspaceDetail } from '../../lib/workspaces';
import { AssigneeAvatar } from '../board/AssigneeAvatar';
import { TagChip } from '../TagChip';
import { EntityChip, type Priority } from '../ui/EntityChip';

export function SearchResults(props: {
  hits: SearchHit[];
  workspaceId: string;
  detail: WorkspaceDetail | null;
}) {
  return (
    <ul
      aria-label="Results"
      class="flex flex-col divide-y divide-orb-line rounded-orb-md border border-orb-line bg-orb-surface shadow-orb-1 empty:hidden"
      onKeyDown={(event) => {
        const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const links = [...event.currentTarget.querySelectorAll('a')];
        const at = links.indexOf(event.target as HTMLAnchorElement);
        links[at + step]?.focus();
      }}
    >
      <For each={props.hits}>
        {(hit) => (
          // content-visibility: long lists cost only what is on screen.
          <li
            data-search-hit
            data-scroll-item={hit.id}
            class="[contain-intrinsic-size:auto_64px] [content-visibility:auto]"
          >
            <a
              href={`${boardPath(hit.board_id, props.workspaceId)}?card=${hit.id}`}
              class="flex flex-col gap-orb-1 px-orb-4 py-orb-3 hover:bg-orb-bg-2 focus-visible:bg-orb-sel"
            >
              <span class="flex items-baseline gap-orb-2">
                <span class="shrink-0 font-orb-mono text-orb-sm text-orb-text-3">
                  {hit.number !== null ? `#${hit.number}` : '—'}
                </span>
                <span
                  class="min-w-0 text-orb-md font-medium break-words text-orb-text"
                  data-card-id={hit.id}
                >
                  {hit.title}
                </span>
              </span>
              <span class="flex flex-wrap items-center gap-orb-2 text-orb-sm text-orb-text-3">
                <span data-board-id={hit.board_id}>{hit.board_name}</span>
                <Show when={hit.resolved_at}>
                  <span class="rounded-orb-full bg-orb-bg-2 px-orb-2">Finished</span>
                </Show>
                <Show when={hit.priority}>
                  <EntityChip entity={{ kind: 'priority', level: hit.priority as Priority }} />
                </Show>
                <For each={hit.tags}>
                  {(tag) => <TagChip tagId={tag.id} fallbackName={tag.name} />}
                </For>
                <For each={hit.assignees}>
                  {(teamId) => (
                    <AssigneeAvatar teamId={teamId} members={props.detail?.members ?? []} />
                  )}
                </For>
              </span>
            </a>
          </li>
        )}
      </For>
    </ul>
  );
}
