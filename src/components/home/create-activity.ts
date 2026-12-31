// The rows behind "Around you": the newest page, the older ones read so far,
// and the filter. Kept outside the component, so Back finds them again.
import { createMemo, createSignal } from 'solid-js';

import {
  ACTIVITY_PAGE,
  olderActivity,
  workspaceActivity,
  type ActivityLine,
} from '../../lib/activity';
import { cacheGet, cachePut } from '../../lib/cache';
import { createBlockRead } from './Block';
import { groupFeed } from './feed';

export type Filter = 'all' | 'people' | 'agents';

/** The older pages, and the id they were asked before. Kept here so Back
 *  finds them again. */
type Older = { anchor: number; rows: ActivityLine[]; ended: boolean };
const olderPages = new Map<string, Older>();
const filters = new Map<string, Filter>();

export function createActivity(props: { workspaceId: string; meId: string }) {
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
  // One request at a time, whichever workspace asked for it.
  const [loading, setLoading] = createSignal(false);
  // The workspace whose last request failed.
  const [failedKey, setFailedKey] = createSignal<string | null>(null);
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
    if (loading()) return;
    setLoading(true);
    setFailedKey(null);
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
      setFailedKey(at);
    } finally {
      setLoading(false);
    }
  };

  return {
    first,
    lines,
    items,
    seenFrom,
    filter,
    setFilter,
    more,
    /** Older pages were read, down to the last one. */
    reachedEnd: () => older()?.ended === true,
    loading,
    failed: () => failedKey() === key(),
    forgive: () => setFailedKey(null),
    showOlder,
  };
}
