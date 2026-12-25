// The rt v2 board surface's unit tests (card #289): the seam's two arms —
// the server render keeps the v1 slice (no channel, no v2 code), the
// browser takes the v2 source — and the behaviors the acceptance criteria
// name: the transport join, the fold through the EXISTING vocabulary, the
// D2 targeted-read notices, the touch's card-view fetch (no snapshot),
// the own echo replacing in place, the revision-gap catch-up firing
// exactly once, and the route-leave lifetime. The client is a fake — the
// transport's narrow seam keeps the database out of the unit scope.
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BoardSnapshot, CardView } from '../../../lib/boards';
import type { BoardTopicSnapshot } from '../../../lib/boards/seed';
import type { RtClientLike } from '../../../lib/rt/connection';
import { resetSpikeNumbers } from '../../../lib/rt/metrics';
import { boardSurfaceSource } from './create-board-rt-source';

// ── fixtures ──────────────────────────────────────────────────────────────

let seq = 0;

const card = (id: string, title = id, over: Partial<CardView> = {}): CardView => ({
  id,
  board_id: 'b1',
  list_id: 'l1',
  title,
  description: '',
  position: 1,
  created_by: 'u1',
  created_at: '',
  updated_at: '',
  client_op: null,
  number: null,
  resolved_at: null,
  resolved_by: null,
  links: [],
  claim: null,
  status_line: '',
  needs_you: false,
  questions: [],
  comment_count: 0,
  last_comment_at: null,
  priority: null,
  tags: [],
  assignees: [],
  ...over,
});

const snapshot = (cards: CardView[] = [], revision = 1): BoardSnapshot => ({
  board: {
    id: 'b1',
    name: 'Board',
    created_by: 'u1',
    workspace_id: 'w1',
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: [
    {
      id: 'l1',
      board_id: 'b1',
      name: 'To do',
      position: 1,
      created_at: '',
      client_op: null,
      description: '',
      deleted_at: null,
      deleted_by: null,
      column_id: 'col',
      resolves_cards: false,
    },
  ],
  cards,
  revision,
  myAccess: 'edit',
  denied: false,
});

/** A fake client (the transport's seam): records channels, hands tests
 *  the broadcast handler, and answers the targeted notice reads from a
 *  rows map — the same shape connection.test.tsx drives. */
function makeClient() {
  const channels: {
    topic: string;
    handler: ((message: { payload: unknown }) => void) | null;
    status: ((status: string) => void) | null;
  }[] = [];
  const removed: string[] = [];
  const rows = new Map<string, Record<string, unknown>>();
  const compositeRows = new Map<string, Record<string, unknown>[]>();
  const topicsByChannel = new Map<object, string>();
  const client: RtClientLike = {
    channel(topic: string) {
      const channel: (typeof channels)[number] = { topic, handler: null, status: null };
      channels.push(channel);
      const handle = {
        on: (
          _event: string,
          _filter: { event: string },
          handler: (message: { payload: unknown }) => void,
        ) => {
          channel.handler = handler;
          return channel;
        },
        subscribe: (callback: (status: string) => void) => {
          channel.status = callback;
        },
      };
      topicsByChannel.set(handle, topic);
      return handle;
    },
    removeChannel: async (channel) => {
      removed.push(topicsByChannel.get(channel as object) ?? 'unknown');
    },
    from: ((table: string) => ({
      select: () => ({
        // The single-read arm rides maybeSingle; the composite read (the
        // visibility re-read) awaits the builder itself — the real client's
        // eq builder is thenable, so the fake is too (unicorn/no-thenable
        // is the accepted shape here, the same trade connection.test.tsx
        // documents).
        eq: (_column: string, value: string) => {
          const single = rows.get(`${table}:${value}`) ?? null;
          const composite = compositeRows.get(`${table}:${value}`) ?? [];
          return {
            maybeSingle: async () => ({ data: single, error: null }),
            then: (resolve: (v: { data: unknown; error: null }) => void) => {
              resolve({ data: composite, error: null });
            },
          };
        },
        in: async () => ({ data: [], error: null }),
      }),
    })) as unknown as RtClientLike['from'],
  };
  return { client, channels, removed, rows, compositeRows };
}

/** The harness: the seam with every v2 dependency injected, plus the
 *  recorded dependencies the tests assert on. Each test takes its own
 *  board id — cachedStream's cache is module-level and shared, and a
 *  warm seed from a previous test would mask the source under test. */
function makeHarness(initial: BoardSnapshot) {
  const boardId = `b${++seq}`;
  const fake = makeClient();
  let snapshotCount = 0;
  const viewCalls: string[][] = [];
  const views = new Map<string, CardView>();
  const deps = {
    client: fake.client,
    readVersions: async () => new Map<string, number>(),
    authToken: async () => 'tok',
    burstMs: 5,
    fetchSnapshot: async () => {
      snapshotCount += 1;
      return initial;
    },
    fetchViews: async (_boardId: string, ids: Set<string>) => {
      viewCalls.push([...ids]);
      return [...ids].map((id) => views.get(id)).filter((v) => v !== undefined);
    },
  };
  // The v1 arm's double: a live stream that yields the initial snapshot
  // and parks — the server-render arm must pull from THIS and nothing
  // else may run.
  const v1Yields: number[] = [];
  const boardLive = async function* (): AsyncIterable<BoardTopicSnapshot> {
    v1Yields.push(1);
    yield { ...initial, chat: [], commentPages: {}, newEvents: [] };
    await new Promise<void>(() => {}); // parks like a live channel
  };
  const source = (v2: boolean) => boardSurfaceSource(boardId, boardLive, { v2 }, deps);
  return { source, deps, fake, v1Yields, count: () => snapshotCount, viewCalls, views, boardId };
}

const broadcast = (
  harness: ReturnType<typeof makeHarness>,
  payload: Record<string, unknown>,
): void => {
  const channel = harness.fake.channels[0];
  if (!channel?.handler) throw new Error('no channel handler yet');
  channel.handler({ payload });
};

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** The join is asynchronous (token → version read → channel): the tests
 *  wait for the subscription before broadcasting. */
const joined = async (harness: ReturnType<typeof makeHarness>): Promise<void> => {
  for (let i = 0; i < 200; i++) {
    if (harness.fake.channels[0]?.handler) return;
    await settled();
  }
  throw new Error('the board topic never joined');
};

beforeEach(() => {
  resetSpikeNumbers();
  vi.restoreAllMocks();
});

describe('the seam (the server render keeps the v1 slice)', () => {
  it('the server-render arm: the v1 slice is the source; no channel, no transport, no v2 code', async () => {
    const h = makeHarness(snapshot());
    const stream: AsyncIterable<BoardSnapshot> = h.source(false);
    const iterator: AsyncIterator<BoardSnapshot, BoardSnapshot> = stream[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value?.board.id).toBe('b1');
    expect(h.v1Yields).toEqual([1]); // the producer pulled, exactly once
    expect(h.fake.channels).toEqual([]); // no channel, no version read, nothing
    expect(h.count()).toBe(0); // the v2 snapshot fetch never ran
    (stream as { cancel?: () => void }).cancel?.();
  });
});

describe('the v2 arm: join, fold-through, notices, echo, catch-up, lifetime', () => {
  it('joins the board topic and yields the initial snapshot from the existing path', async () => {
    const h = makeHarness(snapshot([card('c1')]));
    const stream: AsyncIterable<BoardSnapshot> = h.source(true);
    const iterator: AsyncIterator<BoardSnapshot, BoardSnapshot> = stream[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value?.cards.map((c) => c.id)).toEqual(['c1']);
    expect(h.count()).toBe(1); // one snapshot, the existing server fetch
    await settled();
    expect(h.fake.channels.map((c) => c.topic)).toEqual([`board:${h.boardId}:1`]);
    expect(h.v1Yields).toEqual([]); // the v1 slice is not pulled
    (stream as { cancel?: () => void }).cancel?.();
    await settled();
    expect(h.fake.removed).toEqual([`board:${h.boardId}:1`]); // the route leave disposes
  });

  it('a teammate card row folds through the EXISTING vocabulary — no refetch', async () => {
    const h = makeHarness(snapshot([card('c1')]));
    const stream: AsyncIterable<BoardSnapshot> = h.source(true);
    const iterator: AsyncIterator<BoardSnapshot, BoardSnapshot> = stream[Symbol.asyncIterator]();
    await iterator.next();
    await joined(h);
    broadcast(h, {
      entity: 'card',
      op: 'insert',
      id: 'c2',
      rev: 2,
      row: { id: 'c2', board_id: 'b1', list_id: 'l1', title: 'New card', position: 2 },
    });
    const second = await iterator.next();
    expect(second.value?.cards.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(h.count()).toBe(1); // still just the initial snapshot
    (stream as { cancel?: () => void }).cancel?.();
  });

  it("the revision row folds the cursor — the poll's watermark moves with the topic", async () => {
    const h = makeHarness(snapshot([card('c1')]));
    const stream: AsyncIterable<BoardSnapshot> = h.source(true);
    const iterator: AsyncIterator<BoardSnapshot, BoardSnapshot> = stream[Symbol.asyncIterator]();
    await iterator.next();
    await joined(h);
    broadcast(h, {
      entity: 'revision',
      op: 'update',
      id: 'b1',
      rev: 2,
      row: { board_id: 'b1', revision: 2 },
    });
    const second = await iterator.next();
    expect(second.value?.revision).toBe(2);
    expect(h.count()).toBe(1);
    (stream as { cancel?: () => void }).cancel?.();
  });

  it('own echo: the folded card replaces in place — no duplicate, no revert', async () => {
    const h = makeHarness(snapshot([card('c1', 'Old title')]));
    const stream: AsyncIterable<BoardSnapshot> = h.source(true);
    const iterator: AsyncIterator<BoardSnapshot, BoardSnapshot> = stream[Symbol.asyncIterator]();
    await iterator.next();
    await joined(h);
    // The author's optimistic op applied 'Renamed'; the broadcast echoes it.
    broadcast(h, {
      entity: 'card',
      op: 'update',
      id: 'c1',
      rev: 2,
      row: { id: 'c1', board_id: 'b1', list_id: 'l1', title: 'Renamed', position: 1 },
    });
    const second = await iterator.next();
    const echoed = (second.value?.cards ?? []).filter((c) => c.id === 'c1');
    expect(echoed).toHaveLength(1);
    expect(echoed[0]?.title).toBe('Renamed');
    expect(h.count()).toBe(1);
    (stream as { cancel?: () => void }).cancel?.();
  });

  it("an id-only board notice takes the module's targeted read — no snapshot", async () => {
    const h = makeHarness(snapshot([card('c1')]));
    h.fake.rows.set('boards:b1', { ...snapshot().board, name: 'Renamed board' });
    const stream: AsyncIterable<BoardSnapshot> = h.source(true);
    const iterator: AsyncIterator<BoardSnapshot, BoardSnapshot> = stream[Symbol.asyncIterator]();
    await iterator.next();
    await joined(h);
    broadcast(h, { entity: 'board', op: 'update', id: 'b1' });
    const second = await iterator.next();
    expect(second.value?.board.name).toBe('Renamed board');
    expect(h.count()).toBe(1); // the D2 read answered it, not a refetch
    (stream as { cancel?: () => void }).cancel?.();
  });

  it('an access notice is visibility-shaping: one full resnapshot', async () => {
    const h = makeHarness(snapshot([card('c1')]));
    // The composite re-read answers with the visibility rows it can see.
    h.fake.compositeRows.set(`board_access:a1`, [{ board_id: h.boardId, access: 'view' }]);
    const stream: AsyncIterable<BoardSnapshot> = h.source(true);
    const iterator: AsyncIterator<BoardSnapshot, BoardSnapshot> = stream[Symbol.asyncIterator]();
    await iterator.next();
    await joined(h);
    broadcast(h, { entity: 'board_access', op: 'insert', id: 'a1' });
    const second = await iterator.next();
    expect(second.value?.board.id).toBe('b1');
    expect(h.count()).toBe(2); // the resync arm: initial + one re-snapshot
    (stream as { cancel?: () => void }).cancel?.();
  });

  it("a tag attach resolves through the fold's card-view fetch — no snapshot", async () => {
    const h = makeHarness(snapshot([card('c1')]));
    h.views.set('c1', card('c1', 'c1', { tags: [{ id: 't1', name: 'bug' }] }));
    const stream: AsyncIterable<BoardSnapshot> = h.source(true);
    const iterator: AsyncIterator<BoardSnapshot, BoardSnapshot> = stream[Symbol.asyncIterator]();
    await iterator.next();
    await joined(h);
    broadcast(h, {
      entity: 'card_tag',
      op: 'insert',
      id: 'link1',
      rev: 2,
      row: { card_id: 'c1', tag_id: 't1', board_id: 'b1' },
    });
    const second = await iterator.next();
    expect(h.viewCalls).toEqual([['c1']]); // one small view fetch, exact cards
    expect(second.value?.cards[0]?.tags).toEqual([{ id: 't1', name: 'bug' }]);
    expect(h.count()).toBe(1); // never a full re-snapshot for one attach
    (stream as { cancel?: () => void }).cancel?.();
  });

  it('a revision gap asks for exactly one catch-up — one resnapshot, then rearm', async () => {
    const h = makeHarness(snapshot([card('c1')]));
    const stream: AsyncIterable<BoardSnapshot> = h.source(true);
    const iterator: AsyncIterator<BoardSnapshot, BoardSnapshot> = stream[Symbol.asyncIterator]();
    await iterator.next();
    await joined(h);
    broadcast(h, {
      entity: 'card',
      op: 'update',
      id: 'c1',
      rev: 1,
      row: { id: 'c1', board_id: 'b1', list_id: 'l1', title: 'c1', position: 1 },
    });
    await iterator.next();
    // rev jumps 1 → 3: a gap. The module fires the catch-up once, and the
    // resync folds through the same debounce window as the trigger burst.
    broadcast(h, {
      entity: 'card',
      op: 'update',
      id: 'c1',
      rev: 3,
      row: { id: 'c1', board_id: 'b1', list_id: 'l1', title: 'c1', position: 1 },
    });
    // The catch-up is async through the transport (gap → await replay →
    // fold into the next burst), so pull the iterator until the resync
    // yield lands instead of asserting right after the racy first yield.
    await vi.waitFor(async () => {
      await iterator.next();
      expect(h.count()).toBe(2); // initial + the catch-up's one resnapshot
    });
    // The cursor caught up: the next in-sequence revision fires nothing.
    broadcast(h, {
      entity: 'card',
      op: 'update',
      id: 'c1',
      rev: 4,
      row: { id: 'c1', board_id: 'b1', list_id: 'l1', title: 'c1', position: 1 },
    });
    await iterator.next();
    await settled();
    expect(h.count()).toBe(2);
    (stream as { cancel?: () => void }).cancel?.();
  });
});
