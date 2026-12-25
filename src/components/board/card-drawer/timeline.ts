// Extracted from CardDrawer (card #137): the activity timeline — every
// change to this card. The engine rides only the activity tab; the hook
// is called once from the drawer so signal/effect/memo ownership stays
// with the drawer (a pure move, no behaviour change).
import { createMemo, createSignal } from 'solid-js';

import { createEngine } from '../../../lib/sync';
import { boardSeed, getCardEvents, type CardEventRow } from '../../../lib/boards';
import { timelineSlice as timelineSliceOver } from '../../../lib/board-slices';
import { cachedStream, cancellable, cancelSignal, type CancelSignal } from '../../../lib/cache';
import { EVENTS_PAGE, mayHaveEarlier } from '../../../lib/earlier';
import { boardTopicArm } from '../../../lib/rt/topic-arm';
import type { CardDrawerProps, CardTab } from './types';

// LIVE (phase 3, ADR-4): the events log streams its own rows and the
// 10s poll is gone. The engine rides only the activity tab — the key
// empties when it closes and the source idles without a channel.
type TimelineSnapshot = { list: CardEventRow[] };

/** The engine's empty seed, hoisted so the IDLE key's source can yield
 *  the SAME object (#260): the merge effect resolves the engine only on
 *  a snapshot that isn't `empty` by reference, so an idle (chat-tab)
 *  key must not mark the timeline loaded — offline, the drawer's
 *  activity placeholder reads `resolved()` to say "needs a connection"
 *  instead of the untrue "nothing has happened yet". */
const EMPTY: TimelineSnapshot = { list: [] };

export function createCardTimeline(
  props: CardDrawerProps,
  { cardIdNow, tab }: { cardIdNow: () => string; tab: () => CardTab },
) {
  // Phase 4 (ADR-3): the timeline rides the board TOPIC's event digest —
  // liveQuery dedupes by (name + args), so the drawer adds zero sockets.
  // The slice accumulates: the cold page from one fetch, then the topic's
  // new event rows append through foldTimelineBurst.
  // The slice (lib/board-slices, test-pinned): the topic by the BOARD
  // id, the page by the CARD id — the wrong key would spin a phantom
  // topic whose digests never arrive, masked only by the 20s poll.
  const topicLive = boardSeed;
  const timelineSlice = (cardId: string, signal: CancelSignal) =>
    timelineSliceOver({
      boardId: props.boardId,
      cardId,
      // Card #290 — the topic arm (see messages.ts): the v2 hub in the
      // browser, this file's v1 liveQuery handle for the server render.
      topic: (boardId) => boardTopicArm(boardId, (b) => topicLive(b), signal),
      fetchPage: (id) => getCardEvents(id),
      signal,
    });
  const timelineEngine = createEngine<TimelineSnapshot>({
    // #241 — the engine owns this stream's lifetime: it cancels on drawer
    // close and on the tab key's recompute. The cascade settles every
    // layer's parked pull in order (the wrapper's waiters, the
    // cachedStream generator via its own inner cancel, the slice via its
    // topic race), so the drawer's subscription to the shared board topic
    // releases with the drawer — the board route's subscription keeps
    // the channel alive (the router refcounts consumers).
    streamSource: (key) => {
      const signal = cancelSignal();
      const stream = cachedStream(
        `card-timeline:${key}`,
        () => timelineSlice(key, signal),
        'card-timeline-revalidate',
        'card-timeline-open',
      );
      return cancellable<TimelineSnapshot>(
        (async function* (): AsyncGenerator<TimelineSnapshot> {
          if (!key) {
            yield EMPTY;
            return;
          }
          for await (const list of stream) yield { list };
        })(),
        () => {
          stream.cancel();
          signal.fire();
        },
      );
    },
    key: () => (tab() === 'activity' ? cardIdNow() : ''),
    empty: EMPTY,
    clone: (snapshot) => ({ list: snapshot.list.slice() }),
    merge: (draft, snapshot) => {
      // Read-only trail: the durable list wins outright; the rows are
      // identity-stable (the stream reuses row objects), so unchanged
      // emissions write nothing.
      if (
        draft.list.length !== snapshot.list.length ||
        draft.list.some((row, i) => row !== snapshot.list[i])
      ) {
        draft.list = snapshot.list;
      }
    },
    status: () => topicLive.status(props.boardId),
    refresh: async () => ({ list: await getCardEvents(cardIdNow()) }),
  });
  // #225 — the drawer page is the newest 100 trail rows; older pages
  // load on demand and live OUTSIDE the engine (the comments pattern):
  // the live slice keeps owning the newest window, the merged accessor
  // appends. The trail is id-ascending, so each older page prepends.
  const [older, setOlder] = createSignal<CardEventRow[]>([]);
  const [loadingEarlier, setLoadingEarlier] = createSignal(false);
  const [ranOut, setRanOut] = createSignal(false);
  const loadEarlier = async () => {
    if (loadingEarlier() || ranOut()) return;
    // The oldest row already loaded — an older page sits below it.
    const loaded = [...older(), ...timelineEngine.view().list];
    const oldest = loaded[0]?.id;
    if (oldest === undefined) {
      setRanOut(true);
      return;
    }
    setLoadingEarlier(true);
    try {
      const page = await getCardEvents(cardIdNow(), oldest, EVENTS_PAGE);
      const seen = new Set(loaded.map((row) => row.id));
      setOlder((rows) => [...page.filter((row) => !seen.has(row.id)), ...rows]);
      if (page.length < EVENTS_PAGE) setRanOut(true);
    } catch {
      // best effort — the button stays for another try
    } finally {
      setLoadingEarlier(false);
    }
  };
  const events = () => {
    const seen = new Set<number>();
    return [...older(), ...timelineEngine.view().list].filter((row) =>
      seen.has(row.id) ? false : (seen.add(row.id), true),
    );
  };
  const noMoreEarlier = () =>
    ranOut() || !mayHaveEarlier(timelineEngine.view().list.length, EVENTS_PAGE, events()[0]);
  // The rows pass through as-is: the name lookups live in TimelineRow's
  // internal memos (#136, ui-data rule 3 option 1), which track the
  // store reads per row — a rename repaints the trail without the
  // re-slice dance the old length-keyed memo attempted (a length never
  // changes on a rename, so it never fired for the case it existed for).
  const timelineRows = createMemo(() => events().slice());
  return { events, timelineRows, timelineEngine, loadingEarlier, noMoreEarlier, loadEarlier };
}
