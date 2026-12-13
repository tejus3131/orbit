// "Around you" on a workspace's home (journeys: Home): what happened on the
// things you can see, as cards rather than log lines.
import { For, Show, createMemo, createSignal } from 'solid-js';

import {
  ACTIVITY_PAGE,
  olderActivity,
  workspaceActivity,
  type ActivityLine,
} from '../../lib/activity';
import { cacheGet, cachePut } from '../../lib/cache';
import { useEntities } from '../../lib/entity-store';
import { boardPath } from '../../lib/nav/addresses';
import { refusedOffline } from '../OfflineToast';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { FOCUS } from '../ui/styles';
import { Block, BlockFailure, LIST, createBlockRead } from './Block';
import { dayOf, feedSentence, groupCards, groupFeed, type FeedItem } from './feed';

const FILTERS = [
  { id: 'all', label: 'Everything' },
  { id: 'people', label: 'People' },
  { id: 'agents', label: 'Agents' },
] as const;
type Filter = (typeof FILTERS)[number]['id'];

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function dayLabel(iso: string): string {
  const yesterday = new Date(Date.now() - 86_400_000).toDateString();
  if (dayOf(iso) === new Date().toDateString()) return 'Today';
  if (dayOf(iso) === yesterday) return 'Yesterday';
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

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
    if (!head().agent) return actor();
    return head().mine ? 'Your agent' : `${actor()}’s agent`;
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
          {[head().board_name, time(head().at)].filter(Boolean).join(' · ')}
        </span>
      </span>
    </>
  );
  const row = 'flex items-start gap-orb-3 px-orb-3 py-orb-3 text-orb-base text-orb-text';
  return (
    <li data-scroll-item={String(head().id)}>
      <Show when={href()} fallback={<div class={row}>{body()}</div>}>
        <a class={[row, 'hover:bg-orb-bg-2', FOCUS]} href={href()!}>
          {body()}
        </a>
      </Show>
    </li>
  );
}

/** The older pages, and the id they were asked before. Kept here so Back
 *  finds them again. */
type Older = { anchor: number; rows: ActivityLine[]; ended: boolean };
const olderPages = new Map<string, Older>();
const filters = new Map<string, Filter>();

export function ActivityFeed(props: { workspaceId: string; meId: string }) {
  // Where you were: read once per visit, moved on to now only once the
  // server has answered. Kept on the device, so a second device starts its
  // own line.
  const [since, setSince] = createSignal<number | null>(null);
  let visit: { id: string; previous: Promise<number | null> } | null = null;
  const first = createBlockRead(
    () => props.workspaceId,
    (id) => {
      const key = `seen:ws:${id}`;
      if (visit?.id !== id) {
        setSince(null);
        const previous = cacheGet<number>(key);
        visit = { id, previous };
        void previous.then((at) => {
          if (visit?.id === id) setSince(at);
        });
      }
      const { previous } = visit;
      // Move on only when what is painted came from the server: not the saved
      // copy, even if the server answers after it was shown.
      let live: ActivityLine[] | undefined;
      return workspaceActivity(id, (lines) => (live = lines)).then((shown) => {
        if (shown === live) void previous.then(() => cachePut(key, Date.now()));
        return shown;
      });
    },
  );
  const [loading, setLoading] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const [stored, setStored] = createSignal<{ key: string; pages: Older } | null>(null);
  const key = () => `${props.meId}:${props.workspaceId}`;
  // Kept outside the component, so Back finds the same filter.
  const [picked, setPicked] = createSignal<{ key: string; filter: Filter } | null>(null);
  const filter = (): Filter => {
    const state = picked();
    return state?.key === key() ? state.filter : (filters.get(key()) ?? 'all');
  };
  const setFilter = (next: Filter) => {
    filters.set(key(), next);
    setPicked({ key: key(), filter: next });
  };
  /** The older pages that still join the newest one: after enough news they
   *  would leave a gap, so they are asked for again. */
  const older = (): Older | null => {
    const state = stored();
    const pages = state?.key === key() ? state.pages : olderPages.get(key());
    const oldest = first.data()?.at(-1);
    return pages && oldest && oldest.id <= pages.anchor ? pages : null;
  };

  const lines = createMemo(() => {
    const newest = first.data() ?? [];
    const floor = newest.at(-1)?.id ?? 0;
    return [...newest, ...(older()?.rows.filter((line) => line.id < floor) ?? [])];
  });
  const items = createMemo(() =>
    groupFeed(lines()).filter(
      (item) => filter() === 'all' || item.head.agent === (filter() === 'agents'),
    ),
  );
  /** The first item you had already seen: the line goes above it. */
  const seenFrom = createMemo(() => {
    const at = since();
    if (at === null) return -1;
    const index = items().findIndex((item) => Date.parse(item.head.at) <= at);
    return index > 0 ? index : -1;
  });
  const more = () => !older()?.ended && (first.data()?.length ?? 0) === ACTIVITY_PAGE;

  const showOlder = async () => {
    if (loading() || refusedOffline()) return;
    setLoading(true);
    setFailed(false);
    const id = props.workspaceId;
    const at = key();
    const held = older();
    const rows = held?.rows ?? [];
    const before = lines().at(-1)!.id;
    try {
      const page = await olderActivity(id, before);
      const pages = {
        anchor: held?.anchor ?? before,
        rows: [...rows, ...page],
        ended: page.length < ACTIVITY_PAGE,
      };
      olderPages.set(at, pages);
      setStored({ key: at, pages });
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <BlockFailure when={first.failed()} what="the activity" onRetry={first.retry} />
      <Show when={first.data()}>
        <Block title="Around you">
          <Show
            when={lines().length > 0}
            fallback={<p class="text-orb-md text-orb-text-2">Nothing new from others yet.</p>}
          >
            <div class="mb-orb-3 flex gap-orb-1" role="group" aria-label="Show">
              <For each={FILTERS}>
                {(option) => (
                  <button
                    type="button"
                    aria-pressed={filter() === option.id ? 'true' : 'false'}
                    class={[
                      'rounded-orb-full px-orb-3 py-orb-1 text-orb-sm text-orb-text-2 hover:bg-orb-bg-2 pointer-coarse:min-h-11',
                      'aria-pressed:bg-orb-sel aria-pressed:text-orb-text',
                      FOCUS,
                    ]}
                    onClick={() => setFilter(option.id)}
                  >
                    {option.label}
                  </button>
                )}
              </For>
            </div>
            <Show
              when={items().length > 0}
              fallback={<p class="text-orb-md text-orb-text-2">Nothing here for this filter.</p>}
            >
              <ol class={LIST}>
                <For each={items()} keyed={(item) => item.head.id}>
                  {(item, index) => (
                    <>
                      <Show when={index() === seenFrom()}>
                        <li class="px-orb-3 py-orb-1 text-center text-orb-xs font-medium text-orb-text-2">
                          You were last here
                        </li>
                      </Show>
                      <Show
                        when={
                          index() === 0 ||
                          dayOf(items()[index() - 1]!.head.at) !== dayOf(item().head.at)
                        }
                      >
                        <li class="bg-orb-bg-1 px-orb-3 py-orb-1 text-orb-xs font-medium text-orb-text-2">
                          {dayLabel(item().head.at)}
                        </li>
                      </Show>
                      <Item item={item()} workspaceId={props.workspaceId} />
                    </>
                  )}
                </For>
              </ol>
            </Show>
            <Show when={more()}>
              <div class="mt-orb-3 flex flex-col items-center gap-orb-1">
                <Show when={failed()}>
                  <p class="text-orb-sm text-orb-danger" role="alert">
                    Couldn’t load older activity. Try again.
                  </p>
                </Show>
                <Button variant="ghost" disabled={loading()} onClick={() => void showOlder()}>
                  {loading() ? 'Loading…' : 'Show older'}
                </Button>
              </div>
            </Show>
          </Show>
        </Block>
      </Show>
    </>
  );
}
