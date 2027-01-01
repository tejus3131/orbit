// "Around you" on a workspace's home (journeys: Home): what happened on the
// things you can see, as cards rather than log lines. Older pages come by
// themselves as the end of the list comes near.
import { For, Show, createEffect, createSignal, flush } from 'solid-js';

import { whoDid } from '../../lib/notification-text';
import { useEntities } from '../../lib/entity-store';
import { boardPath } from '../../lib/nav/addresses';
import { useOffline } from '../../lib/use-offline';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { FOCUS } from '../ui/styles';
import { BlockFailure, LIST } from './Block';
import { createActivity, type Filter } from './create-activity';
import { clock, dayLabel, dayOf, feedSentence, groupCards, type FeedItem } from './feed';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Everything' },
  { id: 'people', label: 'People' },
  { id: 'agents', label: 'Agents' },
];

function Item(props: { item: FeedItem; workspaceId: string }) {
  const entities = useEntities();
  const head = () => props.item.head;
  // The roster first, so a rename repaints here too.
  const actor = () =>
    (head().actorId && entities.memberByPersonId(head().actorId!)?.display_name) ||
    head().actor ||
    'Someone';
  const who = () => {
    if (head().kind.startsWith('member_')) return head().subject ?? 'Someone';
    return head().agent ? whoDid(actor(), head().mine, true) : actor();
  };
  const cards = () => groupCards(props.item);
  const href = () => {
    const { board_id: board, card_id: card, kind } = head();
    if (!board) return null;
    const path = boardPath(board, props.workspaceId);
    if (kind === 'chat.message') return `${path}?chat=1`;
    return card && cards().length === 1 ? `${path}?card=${card}` : path;
  };
  const body = () => (
    <>
      <Avatar name={who()} />
      <span class="min-w-0 flex-1">
        <span class="block">
          <span class="font-medium">{who()}</span> {feedSentence(props.item)}
        </span>
        <Show when={cards().length > 1}>
          <span class="mt-orb-1 block text-orb-sm text-orb-text-2">
            <For each={cards().slice(0, 3)}>
              {(name) => <span class="block truncate">{name}</span>}
            </For>
            <Show when={cards().length > 3}>
              <span class="block">and {cards().length - 3} more</span>
            </Show>
          </span>
        </Show>
        <span class="block text-orb-sm text-orb-text-3">
          {[head().board_name, clock(head().at)].filter(Boolean).join(' · ')}
        </span>
      </span>
    </>
  );
  const row =
    'flex items-start gap-orb-3 rounded-[inherit] px-orb-4 py-orb-3 text-orb-base text-orb-text';
  return (
    <li data-scroll-item={String(head().id)}>
      <Show when={href()} fallback={<div class={row}>{body()}</div>}>
        <a class={[row, 'scroll-mt-24 hover:bg-orb-bg-2', FOCUS]} href={href()!}>
          {body()}
        </a>
      </Show>
    </li>
  );
}

/** Pages asked for in a row while nothing pushes the end of the list away: a
 *  filter can hide nearly all of them. After that the person decides. */
const RUN = 5;
/** Rows that make a page worth its request. */
const FILLS = 5;

export function ActivityFeed(props: { workspaceId: string; meId: string }) {
  const offline = useOffline();
  const feed = createActivity(props);
  const { first, filter, items, lines } = feed;
  let section: HTMLElement | undefined;
  /** Stands under the last row. */
  const [end, setEnd] = createSignal<HTMLDivElement | null>(null, { ownedWrite: true });
  let watcher: IntersectionObserver | undefined;

  const [near, setNear] = createSignal(false);
  const [run, setRun] = createSignal(0);
  const loadMore = async () => {
    // Asked anew once the rows are in: where the end is now decides.
    setNear(false);
    setRun((count) => count + 1);
    const before = items().length;
    await feed.showOlder();
    // Real news for the reader, however fast they scroll: go on.
    if (items().length - before >= FILLS) setRun(0);
    const el = end();
    if (!el || !watcher) return;
    watcher.unobserve(el);
    watcher.observe(el);
  };
  const stopped = () => run() >= RUN;
  createEffect(
    () => near() && feed.more() && !feed.loading() && !feed.failed() && !stopped() && !offline(),
    (wanted) => {
      if (wanted) void loadMore();
    },
  );
  // The connection is back: what it stopped goes on by itself.
  createEffect(
    () => offline(),
    (is) => {
      if (!is) feed.forgive();
    },
  );
  createEffect(
    () => end(),
    (el) => {
      if (!el) return;
      const mine = new IntersectionObserver(
        (entries) => {
          const inReach = entries.at(-1)!.isIntersecting;
          setNear(inReach);
          if (!inReach) setRun(0);
        },
        // Most of a screen ahead, so that scrolling rarely meets the end.
        { root: el.closest('[data-scroll-area]'), rootMargin: '0px 0px 800px' },
      );
      watcher = mine;
      mine.observe(el);
      return () => mine.disconnect();
    },
  );

  const pick = (next: Filter) => {
    setRun(0);
    feed.setFilter(next);
    flush();
    // Deep in the list, another list starts at its start.
    const area = section?.closest('[data-scroll-area]');
    if (!section || !area) return;
    const above = section.getBoundingClientRect().top - area.getBoundingClientRect().top;
    if (above < 0) area.scrollTop += above;
  };

  /** What stands under the last row when nothing is on its way. */
  function endNote(): string {
    if (!feed.more()) {
      if (items().length === 0) return 'Nothing here for this filter.';
      return feed.reachedEnd() ? 'That’s everything.' : '';
    }
    if (offline()) return 'Older activity needs a connection.';
    if (feed.failed() || !stopped()) return '';
    const oldest = dayLabel(lines().at(-1)!.at).replace(/^(Today|Yesterday)$/, (day) =>
      day.toLowerCase(),
    );
    return items().length === 0
      ? `Nothing here for this filter, back to ${oldest}.`
      : `Shown back to ${oldest}.`;
  }

  return (
    <>
      <BlockFailure when={first.failed()} what="the activity" onRetry={first.retry} />
      <Show when={first.data()}>
        <section ref={section} class="mt-orb-5" aria-label="Around you">
          <div class="sticky top-0 z-20 -mx-4 flex h-14 items-center justify-between gap-orb-3 bg-orb-bg px-4">
            <h2 class="min-w-0 truncate text-orb-base font-semibold text-orb-text">Around you</h2>
            <Show when={lines().length > 0}>
              <div class="flex gap-orb-1" role="group" aria-label="Show">
                <For each={FILTERS}>
                  {(option) => (
                    <Button
                      variant="ghost"
                      aria-pressed={filter() === option.id ? 'true' : 'false'}
                      onClick={() => pick(option.id)}
                    >
                      {option.label}
                    </Button>
                  )}
                </For>
              </div>
            </Show>
          </div>
          <Show
            when={lines().length > 0}
            fallback={<p class="text-orb-md text-orb-text-2">Nothing new from others yet.</p>}
          >
            <Show when={items().length > 0}>
              <ol class={LIST} aria-busy={feed.loading() ? 'true' : undefined}>
                <For each={items()} keyed={(item) => item.head.id}>
                  {(item, index) => (
                    <>
                      <Show when={index() === feed.seenFrom()}>
                        <li class="px-orb-4 py-orb-1 text-center text-orb-xs font-medium text-orb-text-2">
                          You were last here
                        </li>
                      </Show>
                      <Show
                        when={
                          index() === 0 ||
                          dayOf(items()[index() - 1]!.head.at) !== dayOf(item().head.at)
                        }
                      >
                        {/* Under the filter while its day is on screen. */}
                        <li class="sticky top-14 z-10 bg-orb-bg-1 px-orb-4 py-orb-1 text-orb-xs font-medium text-orb-text-2">
                          {dayLabel(item().head.at)}
                        </li>
                      </Show>
                      <Item item={item()} workspaceId={props.workspaceId} />
                    </>
                  )}
                </For>
              </ol>
            </Show>
            <div ref={setEnd} />
            <div class="flex min-h-14 flex-col items-center justify-center gap-orb-2 py-orb-3 text-orb-sm text-orb-text-2">
              <p role="status" class={{ 'orb-wait': feed.loading() }}>
                {feed.loading() ? 'Loading…' : endNote()}
              </p>
              <Show when={feed.failed() && !offline()}>
                <p role="alert" class="text-orb-danger">
                  Couldn’t load older activity.
                </p>
              </Show>
              <Show when={feed.more() && !feed.loading() && !offline()}>
                <Show when={feed.failed() || stopped()}>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setRun(0);
                      void loadMore();
                    }}
                  >
                    {feed.failed() ? 'Try again' : 'Look further back'}
                  </Button>
                </Show>
              </Show>
            </div>
          </Show>
        </section>
      </Show>
    </>
  );
}
