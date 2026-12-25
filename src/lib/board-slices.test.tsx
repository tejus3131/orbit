// Topic-slice tests (phase 4, ADR-3). The one bug class the fold tests
// cannot see: a slice keyed by the CARD id would spin a phantom, denied
// board topic whose digests never arrive — invisible to everything but
// the 20s poll. These pin the contract: the topic is called with the
// BOARD id, the pages are per-card, and only this card's digest rows
// move the slice.
//
// #241 adds the lifetime half: a slice's subscription to the SHARED
// topic ends with the slice. The owner's cancel signal settles the
// parked pull out-of-band (a quiet channel parks forever; a generator
// suspended at that await can never run its finally — the leak), the
// finally returns the topic iterator, and the router's refcount drops
// the wire only when the LAST consumer is gone.
import { describe, expect, it } from 'vitest';

import { cancelSignal } from './cache';
import { chatSlice, commentsSlice, timelineSlice } from './board-slices';
import type { BoardTopicSnapshot, CardEventRow, CommentRow } from './boards';

// ── fixtures ─────────────────────────────────────────────────────────────

const composite = (
  over: {
    newEvents?: Array<CardEventRow & { card_id: string | null }>;
    commentPages?: Record<string, CommentRow[]>;
  } = {},
): BoardTopicSnapshot =>
  ({
    board: { id: 'b1' },
    lists: [],
    cards: [],
    revision: 0,
    myAccess: 'edit',
    denied: false,
    chat: [],
    commentPages: over.commentPages ?? {},
    newEvents: over.newEvents ?? [],
  }) as unknown as BoardTopicSnapshot;

const evt = (id: number, cardId: string | null): CardEventRow & { card_id: string | null } => ({
  id,
  kind: 'created',
  detail: {},
  actor_id: null,
  card_id: cardId,
  created_at: `2026-01-0${Math.min(id, 9)}T00:00:00Z`,
  agent: false,
});

const comment = (id: string): CommentRow =>
  ({
    id,
    body: 'hi',
    created_at: '2026-01-01T00:00:00Z',
    edited_at: null,
    deleted_at: null,
    deleted_by: null,
    column_id: 'col',
    resolves_cards: false,
    deleted_as: null,
    deleted_as_team_id: null,
    seq: 1,
    client_op: null,
    agent: false,
    author_id: null,
    avatar_url: null,
    author: 'Someone',
  }) as CommentRow;

const DONE = { done: true, value: undefined } as const;

/**
 * A router-shaped shared channel: every `topic()` call is a new SUBSCRIBER
 * on one channel (liveQuery dedupes by name+args; the channel refcounts
 * subscribers and keeps the wire while any remains). `push` is the wire
 * delivering one composite to every live subscriber — the shape the
 * lifetime tests assert against, because it is what the router actually
 * does (the live producers in src/lib/boards/; the router tier in
 * @solidjs/router releases the wire when the refcount hits zero).
 */
function sharedTopic() {
  let subscribers = 0;
  const parked: Array<(result: IteratorResult<BoardTopicSnapshot>) => void> = [];
  const topic = (boardId: string): AsyncIterable<BoardTopicSnapshot> => ({
    [Symbol.asyncIterator]: () => {
      subscribers++;
      let closed = false;
      let parkedHere: ((result: IteratorResult<BoardTopicSnapshot>) => void) | null = null;
      return {
        next: () => {
          if (closed) return Promise.resolve(DONE);
          return new Promise((resolve) => {
            parkedHere = resolve;
            parked.push(resolve);
          });
        },
        return: () => {
          if (!closed) {
            closed = true;
            subscribers--;
            if (parkedHere) {
              const at = parked.indexOf(parkedHere);
              if (at >= 0) parked.splice(at, 1);
              parkedHere(DONE);
            }
          }
          return Promise.resolve(DONE);
        },
      };
    },
  });
  return {
    topic,
    /** The wire delivers one composite to every live subscriber. */
    push: (value: BoardTopicSnapshot) => {
      for (const waiter of parked.splice(0)) waiter({ done: false, value });
    },
    /** Live subscribers on the channel (the router's refcount). */
    live: () => subscribers,
  };
}

/** One macrotask: the microtask chain from a pull to its parked race. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// ── the contract ─────────────────────────────────────────────────────────

describe('topic slices', () => {
  it('the timeline slice subscribes to the topic by the BOARD id', async () => {
    const calls: string[] = [];
    const topic = (boardId: string) => {
      calls.push(boardId);
      return (async function* () {
        yield composite();
      })();
    };
    const rows: CardEventRow[] = [];
    for await (const page of timelineSlice({
      boardId: 'BOARD',
      cardId: 'CARD',
      topic,
      fetchPage: async () => [],
      signal: cancelSignal(),
    })) {
      rows.push(...page);
    }
    expect(calls).toEqual(['BOARD']); // never the card id
  });

  it("the timeline appends only THIS card's events, in bursts", async () => {
    const topic = () =>
      (async function* () {
        yield composite({ newEvents: [evt(1, 'CARD'), evt(2, 'OTHER')] });
        yield composite({ newEvents: [evt(3, 'CARD')] });
        yield composite({ commentPages: { CARD: [] } }); // no events: no yield
      })();
    const pages: CardEventRow[][] = [];
    for await (const page of timelineSlice({
      boardId: 'BOARD',
      cardId: 'CARD',
      topic,
      fetchPage: async () => [evt(0, 'CARD')],
      signal: cancelSignal(),
    })) {
      pages.push(page);
    }
    // The cold page, then two appends; the other card's event never lands;
    // the events-free burst yields nothing.
    expect(pages.map((page) => page.map((row) => row.id))).toEqual([[0], [0, 1], [0, 1, 3]]);
  });

  it("the comments slice subscribes by the BOARD id and replaces on its card's digest", async () => {
    const calls: string[] = [];
    const topic = (boardId: string) => {
      calls.push(boardId);
      return (async function* () {
        yield composite({ commentPages: { OTHER: [comment('x')] } }); // not this card
        yield composite({ commentPages: { CARD: [comment('a')] } });
      })();
    };
    const pages: CommentRow[][] = [];
    for await (const page of commentsSlice({
      boardId: 'BOARD',
      cardId: 'CARD',
      topic,
      fetchPage: async () => [comment('cold')],
      signal: cancelSignal(),
    })) {
      pages.push(page);
    }
    expect(calls).toEqual(['BOARD']);
    expect(pages.map((page) => page.map((row) => row.id))).toEqual([['cold'], ['a']]);
  });
});

// ── the lifetime contract (#241) ───────────────────────────────────────────
// A quiet live channel parks `next()` forever, and a generator suspended
// at that await cannot run its finally — so without the cancel signal the
// slice's subscription outlives its owner (the drawer's, the chat panel's)
// and the shared channel's refcount never drops. Each test pins: the
// owner's cancel settles the parked pull, and the finally returns THIS
// slice's subscriber — while another consumer keeps the channel itself.

describe('slice lifetime (#241)', () => {
  it('the timeline slice releases its shared-topic subscription on cancel', async () => {
    const channel = sharedTopic();
    const signal = cancelSignal();
    const slice = timelineSlice({
      boardId: 'BOARD',
      cardId: 'CARD',
      topic: channel.topic,
      fetchPage: async () => [evt(0, 'CARD')],
      signal,
    });
    const cold = await slice.next();
    expect(cold.done).toBe(false); // the cold page yields before the topic

    const parked = slice.next(); // parks on the topic's quiet channel
    await tick();
    expect(channel.live()).toBe(1); // subscribed

    signal.fire(); // the owner left (drawer close, route leave)
    expect((await parked).done).toBe(true); // the parked pull settles
    expect(channel.live()).toBe(0); // the subscription returned
  });

  it('the comments slice releases its shared-topic subscription on cancel', async () => {
    const channel = sharedTopic();
    const signal = cancelSignal();
    const slice = commentsSlice({
      boardId: 'BOARD',
      cardId: 'CARD',
      topic: channel.topic,
      fetchPage: async () => [comment('cold')],
      signal,
    });
    const cold = await slice.next();
    expect(cold.done).toBe(false);

    const parked = slice.next();
    await tick();
    expect(channel.live()).toBe(1);

    signal.fire();
    expect((await parked).done).toBe(true);
    expect(channel.live()).toBe(0);
  });

  it('the chat slice releases its shared-topic subscription on cancel', async () => {
    const channel = sharedTopic();
    const signal = cancelSignal();
    const slice = chatSlice({ boardId: 'BOARD', topic: channel.topic, signal });
    const parked = slice.next(); // no cold page: parks straight on the topic
    await tick();
    expect(channel.live()).toBe(1);

    signal.fire();
    expect((await parked).done).toBe(true);
    expect(channel.live()).toBe(0);
  });

  it('a released slice never drops the channel while another consumer holds it', async () => {
    const channel = sharedTopic();
    const signal = cancelSignal();
    const slice = timelineSlice({
      boardId: 'BOARD',
      cardId: 'CARD',
      topic: channel.topic,
      fetchPage: async () => [],
      signal,
    });
    await slice.next(); // cold page

    // The board route holds its own subscription to the same (name+args)
    // channel — liveQuery dedupes to one wire, refcounted per subscriber.
    const route = channel.topic('BOARD')[Symbol.asyncIterator]();
    const routeNext = route.next();

    const parked = slice.next(); // the slice parks alongside the route
    await tick();
    expect(channel.live()).toBe(2);

    signal.fire(); // the drawer closes; the route stays
    expect((await parked).done).toBe(true);
    expect(channel.live()).toBe(1); // the route's subscription still holds

    // And the wire keeps delivering to the survivor.
    channel.push(composite({ newEvents: [evt(1, 'CARD')] }));
    const delivered = await routeNext;
    expect(delivered.done).toBe(false);
    expect(channel.live()).toBe(1);
  });
});
