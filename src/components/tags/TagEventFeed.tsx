// What happened to a tag, newest first: every place it was used, each row
// leading there. A search box and a time window narrow it. Render only: the
// feed's state and realtime live in tag-feed.ts.
import { For, Show } from 'solid-js';

import { Avatar } from '../Avatar';
import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import { Input } from '../ui/Input';
import { SectionTitle } from '../ui/SectionTitle';
import { Select } from '../ui/Select';
import { FOCUS } from '../ui/styles';
import type { TagEventRow } from '../../lib/tags';

const TIME_WINDOWS = [
  { value: '', label: 'Any time' },
  { value: '7', label: 'Past week' },
  { value: '30', label: 'Past month' },
  { value: '90', label: 'Past 3 months' },
];

const eventHref = (row: TagEventRow) =>
  row.kind === 'chat'
    ? `/b/${row.board_id}?chat=${row.message_id ?? ''}`
    : row.kind === 'comment'
      ? `/b/${row.board_id}?card=${row.card_id ?? ''}&comment=${row.comment_id ?? ''}`
      : row.kind === 'description'
        ? `/b/${row.board_id}?card=${row.card_id ?? ''}&event=description`
        : `/b/${row.board_id}?card=${row.card_id ?? ''}`;
/** What was done, after the name. */
const eventText = (row: TagEventRow) =>
  row.kind === 'chat'
    ? 'used it in chat'
    : row.kind === 'comment'
      ? `used it in a comment on ${row.card_title}`
      : row.kind === 'description'
        ? `used it in the description of ${row.card_title}`
        : row.kind === 'tagged'
          ? `added it to ${row.card_title}`
          : `removed it from ${row.card_title}`;
const eventTime = (row: TagEventRow) =>
  new Date(row.created_at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
/** For a card's own changes the snippet is its title, which stands above. */
const quoted = (row: TagEventRow) => row.kind !== 'tagged' && row.kind !== 'untagged';

export default function TagEventFeed(props: {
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
      <section>
        <SectionTitle
          actions={
            <div class="w-40">
              <Select
                aria-label="Time window"
                disabled={props.offline}
                value={props.windowDays === null ? '' : String(props.windowDays)}
                options={TIME_WINDOWS}
                onChange={(value) => props.setWindowDays(value ? Number(value) : null)}
              />
            </div>
          }
        >
          Where it was used
        </SectionTitle>
        <div class="mb-orb-3">
          <Input
            type="search"
            placeholder="Search"
            aria-label="Search where it was used"
            disabled={props.offline}
            value={props.queryInput}
            onInput={props.onQueryInput}
          />
        </div>
        <Show
          when={props.events.length > 0 || props.done}
          fallback={
            <p class="text-orb-md text-orb-text-2">
              <Show when={props.offline} fallback={<span class="orb-wait">Loading…</span>}>
                <OfflineNote label="The tag's history needs a connection" />
              </Show>
            </p>
          }
        >
          <ul class="divide-y divide-orb-line rounded-orb-md border border-orb-line bg-orb-surface shadow-orb-1 empty:hidden *:first:rounded-t-orb-md *:last:rounded-b-orb-md">
            <For each={props.events}>
              {(row) => (
                <li data-tag-event="">
                  <a
                    href={eventHref(row)}
                    class={[
                      'flex items-start gap-orb-3 rounded-[inherit] px-orb-4 py-orb-3 hover:bg-orb-bg-2',
                      FOCUS,
                    ]}
                  >
                    <Avatar src={row.avatar_url} name={row.author} size="sm" />
                    <span class="min-w-0 flex-1">
                      <span class="block text-orb-base text-orb-text">
                        <span class="font-medium">{row.author}</span> {eventText(row)}
                      </span>
                      <Show when={quoted(row) && row.snippet}>
                        <span class="block truncate text-orb-sm text-orb-text-2">
                          {row.snippet}
                        </span>
                      </Show>
                      <span class="block text-orb-sm text-orb-text-3">
                        {[row.board_name, eventTime(row)].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </a>
                </li>
              )}
            </For>
          </ul>
          <Show when={props.feedError}>
            <p role="alert" class="mt-orb-2 text-orb-sm text-orb-danger">
              {props.feedError}
            </p>
          </Show>
          <Show
            when={!props.done && !props.feedError}
            fallback={
              <Show when={props.done && props.events.length === 0}>
                <p class="text-orb-md text-orb-text-2">
                  {props.query || props.windowDays !== null
                    ? 'Nothing matches these filters.'
                    : 'Nobody has used this tag yet.'}
                </p>
              </Show>
            }
          >
            <div
              ref={props.attachSentinel}
              class="py-orb-3 text-center text-orb-sm text-orb-text-2"
            >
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
