// Extracted from the team route (card #137): the board-access section —
// which boards this team can reach and at what level. Render-only: the
// teamAccess selector stays with the route; access is managed from each
// board's settings.
import { For, Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';

export function TeamBoardAccess(props: {
  boards: { boardId: string; boardName: string; access: 'edit' | 'view' }[];
}) {
  // L5 rule 7 (card #118): the board-access list sits in its own panel
  // boundary.
  return (
    <PanelBoundary name="board-access" route="team">
      <section class="mt-8">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">
          Board access · {props.boards.length}
        </h2>
        <p class="mb-3 mt-1 text-xs text-neutral-400">
          Managed from each board's settings (⚙ → Team access).
        </p>
        <Show
          when={props.boards.length > 0}
          fallback={<p class="text-sm text-neutral-400">No boards yet.</p>}
        >
          <ul class="flex flex-col gap-1.5">
            <For each={props.boards}>
              {(grant) => (
                <li class="flex items-center justify-between gap-3 rounded-xl border border-neutral-200 px-4 py-2.5 text-sm dark:border-neutral-800">
                  <a
                    href={`/b/${grant.boardId}`}
                    class="min-w-0 flex-1 truncate font-medium hover:text-indigo-600 dark:hover:text-indigo-400"
                  >
                    {grant.boardName}
                  </a>
                  <span
                    class={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      grant.access === 'edit'
                        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                        : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
                    }`}
                  >
                    {grant.access === 'edit' ? 'Write' : 'View'}
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>
    </PanelBoundary>
  );
}
