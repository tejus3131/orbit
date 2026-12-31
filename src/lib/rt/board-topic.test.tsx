// The v2 board topic hub's unit tests (card #290). The bug class the
// fold tests cannot see: a full-row envelope is the row — no refetch —
// so these pin the page maintenance (chat append/edit, comment page
// seed + fold, the event buffer's per-subscriber drain), the tombstone
// mapping (the 0133 id-only delete + the one targeted trail read), the
// author-face resolution (roster first, ONE profiles read as fallback),
// the revision gap's invalidation, and the offline seed's stay-alive
// retry. The client is a fake — the module's narrow seam keeps the
// database out of the unit scope.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cancelSignal, type CancelSignal } from '../cache';
import {
  createRtV2BoardTopic,
  retireRtV2Topics,
  rtV2TopicFor,
  setRtV2AuthorResolver,
  type RtV2AuthorFace,
} from './board-topic';
import type { BoardMessageRow, CommentRow } from '../boards';
import type { RtClientLike } from './connection';

// ── fixtures ─────────────────────────────────────────────────────────

const messageRow = (over: Partial<BoardMessageRow> & { id: string }): BoardMessageRow => ({
  body: 'hello',
  author: 'Someone',
  author_id: 'u1',
  avatar_url: null,
  created_at: '2026-01-01T00:00:00Z',
  seq: 1,
  client_op: null,
  agent: false,
  edited_at: null,
  ...over,
});

const commentRow = (over: Partial<CommentRow> & { id: string }): CommentRow => ({
  body: 'hi',
  author: 'Someone',
  author_id: 'u1',
  avatar_url: null,
  created_at: '2026-01-01T00:00:00Z',
  seq: 1,
  client_op: null,
  agent: false,
  edited_at: null,
  ...over,
});

/** A narrow fake of the transport's client seam: only the profiles read
 *  (the author fallback) and the tombstone reads answer. */
const fakeClient = (tables: Record<string, Record<string, unknown> | null>): RtClientLike =>
  ({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: tables[table] ?? null, error: null }),
        }),
      }),
    }),
  }) as unknown as RtClientLike;

/** Every hub test seeds the chat page explicitly — the default seed is
 *  the server read, which has no business running in a unit test. */
const emptyChat = async (): Promise<BoardMessageRow[]> => [];

/** Pull one value off a composite (the slices' shape). */
const pull = async (
  topic: ReturnType<typeof createRtV2BoardTopic>,
  signal: CancelSignal,
): Promise<{
  chat: BoardMessageRow[];
  commentPages: Record<string, CommentRow[]>;
  newEvents: unknown[];
}> => {
  const it = topic.composite(signal)[Symbol.asyncIterator]();
  try {
    const next = await it.next();
    return next.value;
  } finally {
    void it.return?.();
  }
};

afterEach(() => {
  retireRtV2Topics();
  setRtV2AuthorResolver(() => undefined);
});

// ── the chat page ──────────────────────────────────────────────────────

describe('the chat page', () => {
  it('seeds through the existing read and folds full rows without a refetch', async () => {
    const fetched: string[] = [];
    const topic = createRtV2BoardTopic('b1', {
      fetchChat: async (id) => {
        fetched.push(id);
        return [messageRow({ id: 'm0', seq: 0 })];
      },
    });
    const signal = cancelSignal();
    const first = await pull(topic, signal);
    expect(fetched).toEqual(['b1']);
    expect(first.chat.map((r) => r.id)).toEqual(['m0']);

    // A full-row insert is the row — no second fetch.
    topic.onRows([
      {
        entity: 'board_message',
        id: 'm1',
        op: 'insert',
        row: { id: 'm1', user_id: 'u1', body: 'live', seq: 1, created_at: '2026-01-02T00:00:00Z' },
      },
    ]);
    const second = await pull(topic, signal);
    expect(fetched).toEqual(['b1']);
    expect(second.chat.map((r) => r.id)).toEqual(['m0', 'm1']);
    expect(second.chat[1]!.body).toBe('live');

    // An update patches in place, keeping the sort by seq.
    topic.onRows([
      {
        entity: 'board_message',
        id: 'm0',
        op: 'update',
        row: {
          id: 'm0',
          user_id: 'u1',
          body: 'edited',
          seq: 2,
          created_at: '2026-01-01T00:00:00Z',
          edited_at: '2026-01-03T00:00:00Z',
        },
      },
    ]);
    const third = await pull(topic, signal);
    expect(third.chat.map((r) => r.body)).toEqual(['live', 'edited']);
    expect(third.chat[1]!.edited_at).toBe('2026-01-03T00:00:00Z');
  });

  it('maps the id-only delete to a tombstone through the one trail read', async () => {
    const topic = createRtV2BoardTopic('b1', {
      client: fakeClient({
        messages: {
          id: 'm0',
          deleted_at: '2026-01-04T00:00:00Z',
          deleter: { account_id: 'u2' },
          deleted_as: 'author',
          deleted_as_team_id: null,
        },
      }),
      fetchChat: async () => [messageRow({ id: 'm0' }), messageRow({ id: 'm1', seq: 2 })],
    });
    const signal = cancelSignal();
    await pull(topic, signal);
    topic.onRows([{ entity: 'board_message', id: 'm0', op: 'delete', row: {} }]);
    // The tombstone read is fire-and-forget — let it land before the pull.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const after = await pull(topic, signal);
    const tombstone = after.chat.find((r) => r.id === 'm0');
    expect(tombstone?.body).toBe('');
    expect(tombstone?.deleted_at).toBe('2026-01-04T00:00:00Z');
    expect(tombstone?.deleted_by).toBe('u2');
    // The untouched row stays.
    expect(after.chat.some((r) => r.id === 'm1' && r.body === 'hello')).toBe(true);
  });

  it('leaves the page when the trail read cannot see the row (hard delete)', async () => {
    const topic = createRtV2BoardTopic('b1', {
      client: fakeClient({}), // the read answers null
      fetchChat: async () => [messageRow({ id: 'm0' })],
    });
    const signal = cancelSignal();
    await pull(topic, signal);
    topic.onRows([{ entity: 'board_message', id: 'm0', op: 'delete', row: {} }]);
    const after = await pull(topic, signal);
    expect(after.chat.some((r) => r.id === 'm0')).toBe(false);
  });

  it('ignores rows that arrive before the seed (the snapshot carries them)', async () => {
    let release: (() => void) | undefined;
    const topic = createRtV2BoardTopic('b1', {
      fetchChat: () =>
        new Promise((resolve) => {
          release = () => resolve([messageRow({ id: 'm0' })]);
        }),
    });
    const signal = cancelSignal();
    const pending = pull(topic, signal);
    topic.onRows([
      { entity: 'board_message', id: 'm1', op: 'insert', row: { id: 'm1', body: 'early' } },
    ]);
    release?.();
    const page = await pending;
    // The seed IS the truth; the early row was inside its snapshot.
    expect(page.chat.map((r) => r.id)).toEqual(['m0']);
  });

  it('repaints a version bump that lost its wake within the park bound', async () => {
    // The CI-shard race (card #290): the trail read's upsert+wake lands
    // while the consumer chain is mid-merge — between the last yield and
    // the next park registration — and the wake resolves nothing. The
    // mutation is durable (the version bumped), so the park's bound must
    // flush it: the next loop iteration re-checks versions and yields.
    vi.useFakeTimers();
    try {
      const topic = createRtV2BoardTopic('b1', {
        client: fakeClient({}), // no trail read — the bump is direct
        fetchChat: async () => [messageRow({ id: 'm0' })],
      });
      const signal = cancelSignal();
      const it = topic.composite(signal)[Symbol.asyncIterator]();
      const first = await it.next();
      expect(first.value.chat.map((r: BoardMessageRow) => r.id)).toEqual(['m0']);

      // The mutation WITHOUT its wake — the exact shape of a wake that
      // fired while the consumer was between yields.
      // Drive the internal state through a real delete (drops the row,
      // bumps chatVersion) and swallow the wake by not being parked: the
      // next pull only happens after the bound elapses.
      topic.onRows([{ entity: 'board_message', id: 'm0', op: 'delete', row: {} }]);
      const pending = it.next();
      // No wake can fire (the mutation already happened) — only the
      // park's bound moves the loop.
      await vi.advanceTimersByTimeAsync(499);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(2);
      expect(settled, 'the park bound flushed the lost-wake mutation').toBe(true);
      const result = await pending;
      expect(result.value.chat.some((r: BoardMessageRow) => r.id === 'm0')).toBe(false);
      await it.return?.();
    } finally {
      vi.useRealTimers();
    }
  });
});

// ── the comment pages ──────────────────────────────────────────────────

describe('the comment pages', () => {
  it('seeds a page on the first row of a card, then folds into it', async () => {
    const fetched: string[] = [];
    const topic = createRtV2BoardTopic('b1', {
      fetchChat: emptyChat,
      fetchComments: async (id) => {
        fetched.push(id);
        return [commentRow({ id: 'c0' })];
      },
    });
    const signal = cancelSignal();
    topic.onRows([
      {
        entity: 'card_comment',
        id: 'c1',
        op: 'insert',
        row: { id: 'c1', card_id: 'k1', body: 'new', seq: 1, created_at: '2026-01-02T00:00:00Z' },
      },
    ]);
    // The seed is async — the next pull sees both rows.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const page = await pull(topic, signal);
    expect(fetched).toEqual(['k1']);
    expect(page.commentPages['k1']?.map((r) => r.id)).toEqual(['c0', 'c1']);
  });

  it('delivers a delete scanned across the held pages', async () => {
    const topic = createRtV2BoardTopic('b1', {
      client: fakeClient({ messages: null }),
      fetchChat: emptyChat,
      // Realistic post-delete seed: the server page no longer carries
      // the row (deleted rows leave the durable reads).
      fetchComments: async () => [],
    });
    const signal = cancelSignal();
    await pull(topic, signal); // seed the chat page
    topic.onRows([
      {
        entity: 'card_comment',
        id: 'c0',
        op: 'insert',
        row: { id: 'c0', card_id: 'k1', body: 'x' },
      },
    ]);
    topic.onRows([{ entity: 'card_comment', id: 'c0', op: 'delete', row: {} }]);
    // The seed and the pending fold-in are async — let them settle.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const page = await pull(topic, signal);
    // The delete raced the seed window: the queued insert is dropped,
    // the row never resurrects (an empty durable seed leaves no page).
    expect(page.commentPages['k1']?.some((r) => r.id === 'c0') ?? false).toBe(false);
  });
});

// ── the event buffer ───────────────────────────────────────────────────

describe('the event buffer', () => {
  it('drains each event once per subscriber (the v1 burst shape)', async () => {
    const topic = createRtV2BoardTopic('b1', { fetchChat: emptyChat });
    const aSignal = cancelSignal();
    const bSignal = cancelSignal();
    const a = topic.composite(aSignal)[Symbol.asyncIterator]();
    const b = topic.composite(bSignal)[Symbol.asyncIterator]();
    try {
      const firstA = await a.next();
      const firstB = await b.next();
      expect(firstA.value.newEvents).toEqual([]);
      topic.onRows([
        {
          entity: 'event',
          id: '7',
          op: 'insert',
          row: {
            id: 7,
            kind: 'created',
            card_id: 'k1',
            detail: {},
            actor_id: 'u1',
            created_at: '2026-01-02T00:00:00Z',
          },
        },
      ]);
      const secondA = await a.next();
      const secondB = await b.next();
      expect(secondA.value.newEvents).toHaveLength(1);
      expect(secondB.value.newEvents).toHaveLength(1);
      // Drained: a later chat change wakes A again, and the re-emitted
      // composite carries no event repeats.
      topic.onRows([
        {
          entity: 'board_message',
          id: 'm1',
          op: 'insert',
          row: { id: 'm1', body: 'x', seq: 1, created_at: '2026-01-03T00:00:00Z' },
        },
      ]);
      const thirdA = await a.next();
      expect(thirdA.value.newEvents).toEqual([]);
    } finally {
      void a.return?.();
      void b.return?.();
    }
  });
});

// ── the author faces ───────────────────────────────────────────────────

describe('the author faces', () => {
  it('resolves from the roster first and never queries', async () => {
    let profileReads = 0;
    const topic = createRtV2BoardTopic('b1', {
      client: fakeClientWrapper(() => {
        profileReads += 1;
        return null;
      }),
      fetchChat: async () => [],
    });
    setRtV2AuthorResolver((userId) =>
      userId === 'u1' ? { display_name: 'Mia', avatar_url: 'a.png' } : undefined,
    );
    const signal = cancelSignal();
    await pull(topic, signal);
    topic.onRows([
      {
        entity: 'board_message',
        id: 'm1',
        op: 'insert',
        row: { id: 'm1', user_id: 'u1', body: 'x', seq: 1, created_at: '2026-01-02T00:00:00Z' },
      },
    ]);
    const page = await pull(topic, signal);
    expect(page.chat[0]!.author).toBe('Mia');
    expect(page.chat[0]!.avatar_url).toBe('a.png');
    expect(profileReads).toBe(0);
  });

  it('falls back to ONE profiles read for an unknown author', async () => {
    let profileReads = 0;
    const topic = createRtV2BoardTopic('b1', {
      client: fakeClientWrapper(() => {
        profileReads += 1;
        return { display_name: 'Devon', avatar_url: 'd.png' };
      }),
      fetchChat: async () => [],
    });
    const signal = cancelSignal();
    await pull(topic, signal);
    topic.onRows([
      {
        entity: 'board_message',
        id: 'm1',
        op: 'insert',
        row: { id: 'm1', user_id: 'u9', body: 'x', seq: 1, created_at: '2026-01-02T00:00:00Z' },
      },
      {
        entity: 'board_message',
        id: 'm2',
        op: 'insert',
        row: { id: 'm2', user_id: 'u9', body: 'y', seq: 2, created_at: '2026-01-03T00:00:00Z' },
      },
    ]);
    // The read is in flight — the rows carry the plain face, then the
    // answer lands and the next pull repaints both.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const page = await pull(topic, signal);
    expect(profileReads).toBe(1);
    expect(page.chat.map((r) => r.author)).toEqual(['Devon', 'Devon']);
  });
});

/** The tombstone/author reads go through the same `.from().select().eq()
 *  .maybeSingle()` chain — a counting wrapper over the fake. */
function fakeClientWrapper(answer: () => Record<string, unknown> | null): RtClientLike {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: answer(), error: null }),
        }),
      }),
    }),
  } as unknown as RtClientLike;
}

// ── the drift and registry ─────────────────────────────────────────────

describe('invalidate and the registry', () => {
  it('drops the pages on a revision gap; the next pull re-seeds', async () => {
    let seedCount = 0;
    const topic = createRtV2BoardTopic('b1', {
      fetchChat: async () => {
        seedCount += 1;
        return [messageRow({ id: `m${seedCount}` })];
      },
    });
    const signal = cancelSignal();
    const first = await pull(topic, signal);
    expect(first.chat.map((r) => r.id)).toEqual(['m1']);
    topic.onRows([
      {
        entity: 'board_message',
        id: 'm9',
        op: 'insert',
        row: { id: 'm9', body: 'live', seq: 9, created_at: '2026-01-09T00:00:00Z' },
      },
    ]);
    const live = await pull(topic, signal);
    expect(live.chat).toHaveLength(2);
    topic.invalidate();
    const reseeded = await pull(topic, signal);
    expect(seedCount).toBe(2);
    expect(reseeded.chat.map((r) => r.id)).toEqual(['m2']);
  });

  it('keys the registry by board id and retires on demand', async () => {
    const a = rtV2TopicFor('board-a', { fetchChat: async () => [] });
    const b = rtV2TopicFor('board-b', { fetchChat: async () => [] });
    expect(rtV2TopicFor('board-a')).toBe(a);
    expect(rtV2TopicFor('board-b')).toBe(b);
    retireRtV2Topics(new Set(['board-b']));
    expect(rtV2TopicFor('board-a')).not.toBe(a);
    expect(rtV2TopicFor('board-b')).toBe(b);
  });
});

// ── answers (ADR-0051) ─────────────────────────────────────────────────

describe('an answer', () => {
  const answer = {
    entity: 'board_message',
    op: 'insert',
    id: 'm1',
    row: {
      id: 'm1',
      user_id: 'u1',
      body: 'yes',
      seq: 2,
      created_at: '2026-01-01T00:00:01Z',
      quote: { id: 'm0', user_id: 'u2', agent: false, body: 'shall we?', deleted: false },
    },
  } as never;

  it('carries what it answers, and follows its edit and its deletion', async () => {
    setRtV2AuthorResolver((id) => ({
      display_name: id === 'u2' ? 'Mia' : 'Ada',
      avatar_url: null,
    }));
    const topic = createRtV2BoardTopic('b1', { fetchChat: emptyChat, client: fakeClient({}) });
    const signal = cancelSignal();
    await pull(topic, signal);
    topic.onRows([answer]);
    const quote = async () => (await pull(topic, signal)).chat.find((r) => r.id === 'm1')?.quote;
    expect(await quote()).toMatchObject({ id: 'm0', author: 'Mia', body: 'shall we?' });

    // The original is older than what is loaded, so only the answer shows it.
    topic.onRows([
      {
        entity: 'board_message',
        op: 'update',
        id: 'm0',
        row: { id: 'm0', user_id: 'u2', body: 'shall we go?', edited_at: '2026-01-02T00:00:00Z' },
      } as never,
    ]);
    expect(await quote()).toMatchObject({ body: 'shall we go?', deleted: false });

    topic.onRows([{ entity: 'board_message', op: 'delete', id: 'm0', row: null } as never]);
    expect(await quote()).toMatchObject({ body: '', deleted: true });
  });
});
