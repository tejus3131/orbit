// Extracted from the search route (card #137): the results list — one
// deep-linking row per hit, resolving people from the workspace roster.
// Render-only (props in): the hits, busy and roster signals live in the
// route, beside the search effect that fills them.
import { For, Show } from 'solid-js';

import { Avatar } from '../Avatar';
import { PanelBoundary } from '../PanelBoundary';
import { PriorityPill } from '../PriorityPill';
import { createWindowList } from '../../lib/create-window-list';
import type { SearchHit } from '../../lib/boards';
import type { WorkspaceDetail } from '../../lib/workspaces';

export function SearchResults(props: {
  hits: () => SearchHit[];
  busy: () => boolean;
  /** The workspace roster — creator names and assignee avatars. */
  detail: () => WorkspaceDetail | null;
}) {
  const memberName = (id: string | null) =>
    props.detail()?.members.find((m) => m.user_id === id)?.display_name ?? null;

  // Windowed results (card #139, perf rule 10): a query matching hundreds
  // of cards paints a window around the scroll position, not the world.
  // The page is the scroller (document scroll), so the hook listens on
  // the document and the math subtracts the list's offset in the page.
  let listEl: HTMLUListElement | null = null;
  const windowed = createWindowList({
    rows: () => props.hits(),
    viewport: () => document.documentElement,
    list: () => listEl,
    estimate: 92,
    gap: 8, // gap-2
    rowSelector: '[data-search-hit]',
    documentScroll: true,
  });

  return (
    // No unmount-remount while re-searching: stale results stay on
    // screen (the flash fix) — the loader only shows a cold start.
    <PanelBoundary name="search" route="search">
      <Show
        when={props.hits().length > 0 || !props.busy()}
        fallback={<p class="mt-8 text-sm text-neutral-400">Searching…</p>}
      >
        <p class="mt-6 text-xs text-neutral-400">
          {props.hits().length} card{props.hits().length === 1 ? '' : 's'}
        </p>
        <ul
          ref={(el) => {
            listEl = el;
          }}
          class="mt-3 flex flex-col gap-2"
        >
          {/* Windowed rendering (card #139): long result sets render a
              window around the scroll position; the spacers stand in
              for the off-window rows so the page scroll stays honest. */}
          <Show when={windowed.rendered().start > 0}>
            <li
              aria-hidden="true"
              class="shrink-0"
              style={{ height: `${windowed.rendered().start * 92}px` }}
            />
          </Show>
          <For each={windowed.rendered().slice}>
            {(hit) => (
              <li data-search-hit>
                <a
                  href={`/b/${hit.board_id}?card=${hit.id}`}
                  class="block rounded-xl border border-neutral-200 bg-white p-3.5 transition hover:border-indigo-300 hover:shadow-sm dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-indigo-700"
                >
                  <div class="flex items-start gap-2.5">
                    <span class="mt-0.5 shrink-0 rounded-md bg-neutral-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                      {hit.number !== null ? `#${hit.number}` : '—'}
                    </span>
                    <div class="min-w-0 flex-1">
                      <p class="break-words text-sm font-semibold">{hit.title}</p>
                      <p class="mt-0.5 text-xs text-neutral-400">
                        on{' '}
                        <span class="font-medium text-neutral-500 dark:text-neutral-300">
                          {hit.board_name}
                        </span>{' '}
                        · by {memberName(hit.created_by) ?? 'a former member'} ·{' '}
                        {new Date(hit.updated_at).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </p>
                      <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Show when={hit.resolved_at}>
                          <span class="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                            Resolved
                          </span>
                        </Show>
                        <Show when={hit.priority}>
                          <PriorityPill priority={hit.priority!} />
                        </Show>
                        <For each={hit.tags}>
                          {(tag) => (
                            <span class="rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                              #{tag.name}
                            </span>
                          )}
                        </For>
                        <For each={hit.assignees}>
                          {(userId) => {
                            const person = () =>
                              props.detail()?.members.find((m) => m.user_id === userId);
                            return (
                              <Avatar
                                src={person()?.avatar_url}
                                name={person()?.display_name}
                                email={person()?.email}
                                size="sm"
                              />
                            );
                          }}
                        </For>
                      </div>
                    </div>
                  </div>
                </a>
              </li>
            )}
          </For>
          <Show when={windowed.rendered().end < props.hits().length}>
            <li
              aria-hidden="true"
              class="shrink-0"
              style={{ height: `${(props.hits().length - windowed.rendered().end) * 92}px` }}
            />
          </Show>
        </ul>
      </Show>
    </PanelBoundary>
  );
}
