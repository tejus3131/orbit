// Extracted from the tag route (card #137): the event capsule — the
// filter row (search + time window) over one infinite feed, each row
// linking to where the event happened. Render-only: props in, events
// out; the feed's state and realtime live in the route's feed hook.
import { For, Show } from 'solid-js';

import { Avatar } from '../Avatar';
import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import type { TagEventRow } from '../../lib/tags';

const TIME_WINDOWS: Array<{ id: string; label: string; days: number | null }> = [
  { id: 'any', label: 'Any time', days: null },
  { id: '7', label: 'Past week', days: 7 },
  { id: '30', label: 'Past month', days: 30 },
  { id: '90', label: 'Past 3 months', days: 90 },
];

const kindLabel: Record<TagEventRow['kind'], string> = {
  chat: 'chat',
  comment: 'comment',
  description: 'description',
  tagged: 'added to card',
  untagged: 'removed from card',
};
const eventHref = (row: TagEventRow) =>
  row.kind === 'chat'
    ? `/b/${row.board_id}?chat=${row.message_id ?? ''}`
    : row.kind === 'comment'
      ? `/b/${row.board_id}?card=${row.card_id ?? ''}&comment=${row.comment_id ?? ''}`
      : row.kind === 'description'
        ? `/b/${row.board_id}?card=${row.card_id ?? ''}&event=description`
        : `/b/${row.board_id}?card=${row.card_id ?? ''}`;
const eventWhere = (row: TagEventRow) =>
  row.kind === 'chat'
    ? `in #${row.board_name}`
    : row.kind === 'tagged'
      ? `added this tag to #${row.card_title}`
      : row.kind === 'untagged'
        ? `removed this tag from #${row.card_title}`
        : row.kind === 'description'
          ? `in #${row.card_title}'s description`
          : `on #${row.card_title} · ${row.board_name}`;

export function TagEventFeed(props: {
  queryInput: string;
  onQueryInput: (value: string) => void;
  windowDays: number | null;
  setWindowDays: (value: number | null) => void;
  query: string;
  offline: boolean;
  events: TagEventRow[];
  busy: boolean;
  done: boolean;
  feedError: string | null;
  attachSentinel: (el: HTMLDivElement) => void;
}) {
  // L5 rule 7 (card #118): the event capsule sits in its own panel
  // boundary.
  return (
    <PanelBoundary name="tag-feed" route="tag">
      <section class="mt-8">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-xs font-semibold uppercase tracking-wide text-neutral-400">
            Everything about this tag
          </h2>
          <div class="flex items-center gap-2">
            <input
              class="w-44 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs shadow-sm outline-none focus:border-orb-accent focus:ring-2 focus:ring-orb-accent/20 disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900"
              placeholder="Search these entries…"
              disabled={props.offline}
              value={props.queryInput}
              onInput={(event) => props.onQueryInput(event.currentTarget.value)}
            />
            <select
              aria-label="Time window"
              disabled={props.offline}
              class="rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs shadow-sm outline-none focus:border-orb-accent disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900"
              value={props.windowDays ?? 'any'}
              onChange={(event) => {
                const found = TIME_WINDOWS.find((w) => w.id === event.currentTarget.value);
                props.setWindowDays(found?.days ?? null);
              }}
            >
              <For each={TIME_WINDOWS}>{(w) => <option value={w.id}>{w.label}</option>}</For>
            </select>
          </div>
        </div>
        <Show
          when={props.events.length > 0 || props.done}
          fallback={
            <p class="mt-2 text-sm text-neutral-400">
              <Show when={props.offline} fallback={<span class="orb-wait">Loading…</span>}>
                <OfflineNote label="The tag's history needs a connection" />
              </Show>
            </p>
          }
        >
          <ul class="mt-2 flex flex-col gap-2">
            <For each={props.events}>
              {(row) => (
                <li>
                  <a
                    href={eventHref(row)}
                    class="flex items-start gap-2.5 rounded-xl px-2 py-2 hover:bg-neutral-50 dark:hover:bg-neutral-900"
                  >
                    <Avatar src={row.avatar_url} name={row.author} size="sm" />
                    <span class="min-w-0 flex-1">
                      <span class="flex items-center gap-2 text-orb-xs text-neutral-400">
                        <span class="font-semibold text-neutral-500 dark:text-neutral-300">
                          {row.author}
                        </span>
                        <span class="rounded bg-neutral-100 px-1 py-0.5 text-orb-xs font-semibold uppercase tracking-wide text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                          {kindLabel[row.kind]}
                        </span>
                        <time>
                          {new Date(row.created_at).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </time>
                      </span>
                      <span class="mt-0.5 block text-sm text-neutral-700 dark:text-neutral-300">
                        {eventWhere(row)}
                      </span>
                      <span class="mt-0.5 block truncate text-xs text-neutral-400">
                        {row.snippet}
                      </span>
                    </span>
                  </a>
                </li>
              )}
            </For>
          </ul>
          <Show when={props.feedError}>
            <p class="mt-2 text-xs text-rose-600 dark:text-rose-400">{props.feedError}</p>
          </Show>
          <Show
            when={!props.done && !props.feedError}
            fallback={
              <Show when={props.done && props.events.length === 0}>
                <p class="mt-3 text-sm text-neutral-400">
                  {props.query || props.windowDays !== null
                    ? 'Nothing matches these filters.'
                    : 'Nothing has cited this tag yet — no chat messages, comments, descriptions, or cards.'}
                </p>
              </Show>
            }
          >
            <div ref={props.attachSentinel} class="py-3 text-center text-xs text-neutral-400">
              <Show when={props.busy}>
                <span class="orb-wait">Loading…</span>
              </Show>
              <Show when={props.offline}>
                <OfflineNote label="More history needs a connection" />
              </Show>
            </div>
          </Show>
        </Show>
      </section>
    </PanelBoundary>
  );
}
