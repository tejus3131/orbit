// The drawer's topic slices (phase 4, ADR-3) — the per-card surfaces of
// the board composite. Extracted from the route so the KEY CONTRACT is
// testable with a mock topic: the topic is subscribed by the BOARD id
// (the composite is board-scoped) while the page data is per-CARD — a
// slice that keyed the topic by the card id would spin a phantom, denied
// board topic whose digests never arrive, and only the engine's 20s
// durable poll would mask the bug. The mock-topic tests pin the right
// key and the per-card filtering; the fold tests can't see either.
//
// #241 — the lifetime contract: a slice's subscription to the SHARED
// topic ends with the slice. A quiet channel parks its `next()` forever
// and a generator suspended at that await cannot run its `finally`, so
// each pull races the owner's cancel signal; when it wins, the `finally`
// returns the topic iterator — the router's refcount drops the moment
// the consumer is gone (route leave, drawer close), never left to GC.
import { raceCancel, type CancelSignal } from './cache';
import { foldTimelineBurst } from './board-fold';
import type { BoardMessageRow, BoardTopicSnapshot, CardEventRow, CommentRow } from './boards';

/**
 * The part of the board composite the slices read. The v1 producer (the
 * boardStream liveQuery) yields the full snapshot; the rt v2 hub
 * (lib/rt/board-topic.ts, card #290) yields exactly this — the slices
 * are topic-agnostic, so both arms feed them unchanged.
 */
export type TopicComposite = Pick<BoardTopicSnapshot, 'chat' | 'commentPages' | 'newEvents'>;

/** The topic accessor's contract: sync (the v1 liveQuery handle) or
 *  promised (the v2 arm resolves the flag before choosing a hub). */
type TopicHandle = AsyncIterable<TopicComposite> | Promise<AsyncIterable<TopicComposite>>;
type TopicAccessor = (boardId: string) => TopicHandle;

/**
 * The timeline slice: the cold page from one fetch, then the topic's new
 * event rows for THIS card append through foldTimelineBurst (monotonic —
 * out-of-order arrivals skip; the engine's durable poll converges them,
 * the same bound the standalone producer kept).
 */
export function timelineSlice(input: {
  boardId: string;
  cardId: string;
  /** The topic accessor — called with the BOARD id. */
  topic: TopicAccessor;
  fetchPage: (cardId: string) => Promise<CardEventRow[]>;
  /** Fired by the owning stream's cancel (#241) — see the header. */
  signal: CancelSignal;
}): AsyncGenerator<CardEventRow[]> {
  return (async function* () {
    let page = await input.fetchPage(input.cardId);
    yield page;
    const topic = await input.topic(input.boardId);
    const it = topic[Symbol.asyncIterator]();
    let held = true; // our subscription the channel must get back
    try {
      while (true) {
        const pulled = await raceCancel(it.next(), input.signal);
        if (pulled === 'cancelled') return;
        if (pulled.done) {
          // The topic ended itself; returning a finished iterator would
          // release the channel's refcount a second time.
          held = false;
          return;
        }
        const composite = pulled.value;
        if (composite.newEvents.length === 0) continue;
        const mine = composite.newEvents.filter((row) => row.card_id === input.cardId);
        if (mine.length === 0) continue;
        const folded = foldTimelineBurst(page, mine);
        if (folded) {
          page = folded;
          yield page;
        }
      }
    } finally {
      if (held) it.return?.();
    }
  })();
}

/**
 * The comments slice: the cold page from one fetch, then the digest's
 * page for THIS card replaces it whenever the card's comments changed.
 */
export function commentsSlice(input: {
  boardId: string;
  cardId: string;
  /** The topic accessor — called with the BOARD id. */
  topic: TopicAccessor;
  fetchPage: (cardId: string) => Promise<CommentRow[]>;
  /** Fired by the owning stream's cancel (#241) — see the header. */
  signal: CancelSignal;
}): AsyncGenerator<CommentRow[]> {
  return (async function* () {
    let page = await input.fetchPage(input.cardId);
    yield page;
    const topic = await input.topic(input.boardId);
    const it = topic[Symbol.asyncIterator]();
    let held = true;
    try {
      while (true) {
        const pulled = await raceCancel(it.next(), input.signal);
        if (pulled === 'cancelled') return;
        if (pulled.done) {
          held = false;
          return;
        }
        const digest = pulled.value.commentPages[input.cardId];
        if (digest) {
          page = digest;
          yield page;
        }
      }
    } finally {
      if (held) it.return?.();
    }
  })();
}

/**
 * The board chat's slice: the chat page straight off the topic's
 * composite — no cold fetch, the board engine's connection already
 * warmed the topic and this slice rides the same shared channel (ADR-3,
 * the same shape as the drawer's two). Extracted from BoardChat (#241)
 * so its lifetime contract is unit-testable like the other two's.
 */
export function chatSlice(input: {
  boardId: string;
  /** The topic accessor — called with the BOARD id. */
  topic: TopicAccessor;
  /** Fired by the owning stream's cancel (#241) — see the header. */
  signal: CancelSignal;
}): AsyncGenerator<BoardMessageRow[]> {
  return (async function* () {
    const topic = await input.topic(input.boardId);
    const it = topic[Symbol.asyncIterator]();
    let held = true;
    try {
      while (true) {
        const pulled = await raceCancel(it.next(), input.signal);
        if (pulled === 'cancelled') return;
        if (pulled.done) {
          held = false;
          return;
        }
        yield pulled.value.chat;
      }
    } finally {
      if (held) it.return?.();
    }
  })();
}
