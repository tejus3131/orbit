// The chat-history write-through (card #149) under the fake IndexedDB —
// the same harness the cache backend suite runs under (cache-idb-fake.ts):
// these tests exercise the real IndexedDB path, not the memory fallback.
import { afterEach, describe, expect, it } from 'vitest';

import { cacheClear, cacheGet } from './cache';
import { installFakeIdb } from './cache-idb-fake';
import {
  type ChatIndexEntry,
  type ChatRowLike,
  boardChatIndexKey,
  cardCommentsIndexKey,
  commentKey,
  freshChatRows,
  messageKey,
  putChatPage,
  putChatRow,
  readChatPage,
} from './chat-cache';

/** cachePut is fire-and-forget by design; tests wait a macrotask so
 *  every pending write has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

const rows = installFakeIdb();

afterEach(async () => {
  cacheClear();
  await settle();
});

// A minimal durable chat row: the fields the write-through and the read
// order actually touch.
const row = (id: string, seq: number, overrides: Partial<ChatRowLike> = {}): ChatRowLike => ({
  id,
  body: `body ${id}`,
  author: 'amy',
  author_id: 'u1',
  avatar_url: null,
  created_at: new Date(2026, 0, 1, 0, 0, seq).toISOString(),
  edited_at: null,
  seq,
  client_op: null,
  ...overrides,
});

describe('chat-cache — the write-through (ADR-2 keys, #149)', () => {
  it('round-trips a page: rows under their natural ids, ordered read-back', async () => {
    await putChatPage(boardChatIndexKey('b1'), messageKey, [row('m2', 2), row('m1', 1)], 300);
    await settle();
    expect(rows.has(`message:m1`)).toBe(true);
    expect(rows.has(`message:m2`)).toBe(true);
    const back = await readChatPage<ChatRowLike>(boardChatIndexKey('b1'), messageKey);
    expect(back.map((r) => r.id)).toEqual(['m1', 'm2']);
  });

  it('scopes by surface: a board chat and a card thread do not share keys', async () => {
    await putChatPage(boardChatIndexKey('b1'), messageKey, [row('m1', 1)], 300);
    await putChatPage(cardCommentsIndexKey('c1'), commentKey, [row('k1', 1)], 100);
    await settle();
    const chat = await readChatPage<ChatRowLike>(boardChatIndexKey('b1'), messageKey);
    const comments = await readChatPage<ChatRowLike>(cardCommentsIndexKey('c1'), commentKey);
    expect(chat.map((r) => r.id)).toEqual(['m1']);
    expect(comments.map((r) => r.id)).toEqual(['k1']);
  });

  it('merges an older page behind the newest window and keeps send order', async () => {
    await putChatPage(boardChatIndexKey('b1'), messageKey, [row('m9', 9), row('m8', 8)], 300);
    // The older page lands last (the user scrolled) but holds the
    // lowest sequences — the index re-orders by seq.
    await putChatPage(boardChatIndexKey('b1'), messageKey, [row('m7', 7)], 300);
    await settle();
    const back = await readChatPage<ChatRowLike>(boardChatIndexKey('b1'), messageKey);
    expect(back.map((r) => r.id)).toEqual(['m7', 'm8', 'm9']);
  });

  it('evicts by send order at the bound, rows with the index', async () => {
    const page = [row('m1', 1), row('m2', 2), row('m3', 3)];
    await putChatPage(boardChatIndexKey('b1'), messageKey, page, 3);
    await putChatPage(boardChatIndexKey('b1'), messageKey, [row('m4', 4)], 3);
    await settle();
    const index = await cacheGet<ChatIndexEntry[]>(boardChatIndexKey('b1'));
    expect(index?.map((e) => e.id)).toEqual(['m2', 'm3', 'm4']);
    expect(rows.has('message:m1')).toBe(false);
    expect(rows.has('message:m4')).toBe(true);
  });

  it('an empty page writes nothing (the prior index stands)', async () => {
    await putChatPage(boardChatIndexKey('b1'), messageKey, [row('m1', 1)], 300);
    await settle();
    await putChatPage(boardChatIndexKey('b1'), messageKey, [], 300);
    await settle();
    const index = await cacheGet<ChatIndexEntry[]>(boardChatIndexKey('b1'));
    expect(index?.map((e) => e.id)).toEqual(['m1']);
  });

  it('putChatRow persists an edit or tombstone over its indexed row', async () => {
    await putChatPage(boardChatIndexKey('b1'), messageKey, [row('m1', 1)], 300);
    await settle();
    putChatRow(messageKey, row('m1', 1, { body: 'edited', edited_at: '2026-01-02T00:00:00Z' }));
    await settle();
    const back = await readChatPage<ChatRowLike>(boardChatIndexKey('b1'), messageKey);
    expect(back[0]?.body).toBe('edited');
  });

  it('a stale index entry whose row is gone reads as a miss', async () => {
    await putChatPage(boardChatIndexKey('b1'), messageKey, [row('m1', 1), row('m2', 2)], 300);
    await settle();
    rows.delete('message:m1'); // evicted underneath the index (LRU, purge)
    const back = await readChatPage<ChatRowLike>(boardChatIndexKey('b1'), messageKey);
    expect(back.map((r) => r.id)).toEqual(['m2']);
  });

  it('freshChatRows is fill-only: the window row wins over its cached twin', () => {
    const cached = [row('m1', 1), row('m2', 2), row('m9', 9)];
    const missing = freshChatRows(cached, new Set(['m9']));
    expect(missing.map((r) => r.id)).toEqual(['m1', 'm2']);
  });
});
