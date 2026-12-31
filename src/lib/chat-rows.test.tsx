// The chat-row merge (#230): every ordering edge of the provisional→
// durable identity swap, pinned here so the board chat and the card
// drawer's comment thread can share one implementation. Pure inputs —
// no engine, no Solid.
import { describe, expect, it } from 'vitest';

import { addPendingRow, chatRowKey, mergeChatRows, type ChatRow } from './chat-rows';

const row = (id: string, over: Partial<ChatRow> = {}): ChatRow => ({
  id,
  body: 'hello',
  author: 'Me',
  author_id: 'u1',
  avatar_url: null,
  created_at: '2026-12-02T00:00:00Z',
  edited_at: null,
  client_op: null,
  ...over,
});

describe('mergeChatRows', () => {
  it('adopts the durable identity onto a guarded provisional row — one row, no duplicate', () => {
    const provisional = row('temp-1', {
      client_op: 'op-1',
      body: 'edited',
      created_at: '2026-12-02T00:00:01Z',
    });
    const draft = { list: [provisional] };
    const server = [
      row('real-1', {
        client_op: 'op-1',
        body: 'hello',
        seq: 3,
        created_at: '2026-12-02T00:00:00.500Z',
      }),
    ];
    mergeChatRows(draft, server, new Set(['temp-1']));
    expect(draft.list).toHaveLength(1); // the durable twin entered through the kept row
    // In place, same object: <For> keys by reference, so the row's DOM
    // (an editor open inside it) survives the swap.
    expect(draft.list[0]).toBe(provisional);
    expect(draft.list[0]).toMatchObject({
      id: 'real-1',
      client_op: 'op-1',
      body: 'edited',
      seq: 3,
    });
    // The server's stamps won over the client's optimistic ones.
    expect(draft.list[0]?.created_at).toBe('2026-12-02T00:00:00.500Z');
  });

  it('holds the optimistic tombstone through the swap', () => {
    const draft = {
      list: [
        row('temp-1', {
          client_op: 'op-1',
          body: '',
          deleted_at: '2026-12-02T00:00:02Z',
          deleted_by: 'u1',
          deleted_as: 'author',
        }),
      ],
    };
    const server = [row('real-1', { client_op: 'op-1', body: 'hello' })];
    mergeChatRows(draft, server, new Set(['temp-1']));
    expect(draft.list).toHaveLength(1);
    expect(draft.list[0]).toMatchObject({
      id: 'real-1',
      body: '',
      deleted_at: '2026-12-02T00:00:02Z',
    });
  });

  it('drops an unguarded provisional row when its durable twin lands (the pre-#230 swap)', () => {
    const draft = { list: [row('temp-1', { client_op: 'op-1' })] };
    const server = [row('real-1', { client_op: 'op-1', seq: 1 })];
    mergeChatRows(draft, server, new Set());
    expect(draft.list.map((entry) => entry.id)).toEqual(['real-1']);
    // The durable row is a snapshot-isolated copy, never the wire's own
    // object — an in-place local edit must not poison the snapshot.
    expect(draft.list[0]).not.toBe(server[0]);
  });

  it('never adopts across null client_ops (MCP rows are not provisional twins)', () => {
    const draft = { list: [row('temp-1', { client_op: null })] };
    const server = [row('real-1', { client_op: null })];
    mergeChatRows(draft, server, new Set(['temp-1']));
    expect(draft.list.map((entry) => entry.id).sort()).toEqual(['real-1', 'temp-1']);
  });

  it('keeps object identity for unchanged durable rows (For-keyed DOM reuse)', () => {
    const existing = row('c1');
    const draft = { list: [existing] };
    mergeChatRows(draft, [row('c1')], new Set());
    expect(draft.list[0]).toBe(existing);
  });

  it('sorts by the durable seq once adopted (provisional rows sort last)', () => {
    const draft = { list: [row('m1', { seq: 1 }), row('temp-9', { client_op: 'op-9' })] };
    const server = [
      row('m1', { seq: 1 }),
      row('m2', { seq: 2 }),
      row('real-9', { client_op: 'op-9', seq: 3 }),
    ];
    mergeChatRows(draft, server, new Set(['temp-9']));
    expect(draft.list.map((entry) => entry.id)).toEqual(['m1', 'm2', 'real-9']);
  });

  it('chatRowKey: the client_op when the row carries one, the id otherwise', () => {
    expect(chatRowKey(row('t1', { client_op: 'op-1' }))).toBe('op-1');
    expect(chatRowKey(row('t1'))).toBe('t1');
  });

  it('holds an unguarded provisional row through the swap in place (#230 reopened: an open editor)', () => {
    // No op guards this row — an open editor is not an op — so without
    // the hold its object would be replaced (the pre-#230 swap) and
    // <For> would tear the editor's DOM down mid-edit.
    const provisional = row('temp-1', { client_op: 'op-1', body: 'fresh' });
    const draft = { list: [provisional] };
    const server = [
      row('real-1', {
        client_op: 'op-1',
        body: 'fresh',
        seq: 3,
        created_at: '2026-12-02T00:00:00.500Z',
      }),
    ];
    mergeChatRows(draft, server, new Set(), 'op-1');
    expect(draft.list).toHaveLength(1); // the durable twin entered through the held row
    expect(draft.list[0]).toBe(provisional); // in place: same object, DOM survives
    expect(draft.list[0]).toMatchObject({ id: 'real-1', client_op: 'op-1', seq: 3 });
    expect(draft.list[0]?.created_at).toBe('2026-12-02T00:00:00.500Z');
  });

  it('a hold on an already-durable row keeps nothing — remote edits still land', () => {
    // The hold outlives the swap it was opened for; from the next pass
    // the row is durable and must fold normally, or the hold would
    // silently become a permanent local-wins guard.
    const existing = row('real-1', { client_op: 'op-1', body: 'stale' });
    const draft = { list: [existing] };
    const server = [row('real-1', { client_op: 'op-1', body: 'remote edit', seq: 3 })];
    mergeChatRows(draft, server, new Set(), 'op-1');
    expect(draft.list).toHaveLength(1);
    expect(draft.list[0]?.body).toBe('remote edit');
    // In place: the editor still open on it keeps its DOM.
    expect(draft.list[0]).toBe(existing);
  });

  it('a hold without a durable twin in the pass keeps nothing — a failed create still reverts', () => {
    // The twin is the swap; without it there is nothing to survive, and
    // the provisional row must still drop when its create failed.
    const draft = { list: [row('temp-1', { client_op: 'op-1' })] };
    mergeChatRows(draft, [row('m2', { client_op: null })], new Set(), 'op-1');
    expect(draft.list.map((entry) => entry.id)).toEqual(['m2']);
  });

  it('a hold that matches no row is inert', () => {
    const draft = { list: [row('temp-1', { client_op: 'op-1' })] };
    const server = [row('real-1', { client_op: 'op-1', seq: 1 })];
    mergeChatRows(draft, server, new Set(['temp-1']), 'op-other');
    // op-1 is guarded, so the row swaps in place regardless of the hold.
    expect(draft.list[0]).toMatchObject({ id: 'real-1', client_op: 'op-1' });
  });

  // The shapes as the surfaces really build them: the optimistic
  // prediction carries only its own fields, in its own order; the
  // server's rows arrive in the query's order with the full key set.
  // The folds after the swap must not care about the difference.
  const prediction = (over: Partial<ChatRow> = {}): ChatRow => ({
    id: 'temp-1',
    body: 'fresh',
    author: 'Mia Member',
    author_id: 'u1',
    avatar_url: null,
    created_at: '2026-12-02T00:00:00Z',
    edited_at: null,
    client_op: 'op-1',
    ...over,
  });
  const serverRow = (over: Partial<ChatRow> = {}): ChatRow => ({
    id: 'real-1',
    body: 'fresh',
    created_at: '2026-12-02T00:00:00.500Z',
    edited_at: null,
    deleted_at: null,
    deleted_by: null,
    deleted_as: null,
    deleted_as_team_id: null,
    seq: 3,
    agent: false,
    client_op: 'op-1',
    author_id: 'u1',
    avatar_url: null,
    author: 'Mia Member',
    ...over,
  });

  it('a swapped row keeps its object on the NEXT fold too (the post-echo refresh, #230 reopened)', () => {
    // The swap itself keeps the row in place; 2.5s later the engine's
    // post-echo refresh folds the identical server page again. That
    // fold has no guard and no hold left — only the identity-stable
    // compare — and a key-order-sensitive compare (JSON.stringify)
    // would call the unchanged swapped row "changed", replace its
    // object and tear the still-open editor's DOM down with it.
    const draft = { list: [prediction()] };
    mergeChatRows(draft, [serverRow()], new Set(), 'op-1'); // the swap
    expect(draft.list[0]).toMatchObject({ id: 'real-1', seq: 3 });
    const swapped = draft.list[0]!;
    mergeChatRows(draft, [serverRow()], new Set()); // the refresh: same page, fresh objects
    expect(draft.list[0]).toBe(swapped);
  });

  it('the swap adopts the tombstone fields the prediction never carried', () => {
    const draft = { list: [prediction()] };
    mergeChatRows(draft, [serverRow({ deleted_at: '2026-12-02T00:00:01Z' })], new Set(), 'op-1');
    // The prediction had no tombstone keys at all; the swapped row now
    // carries the durable ones, so later folds compare it equal.
    expect(draft.list[0]).toMatchObject({
      deleted_at: '2026-12-02T00:00:01Z',
      deleted_by: null,
      deleted_as: null,
      deleted_as_team_id: null,
      agent: false,
    });
  });

  it('an in-flight delete still wins: its optimistic tombstone beats the adopted one', () => {
    const draft = {
      list: [
        prediction({ deleted_at: '2026-12-02T00:00:02Z', deleted_by: 'u1', deleted_as: 'author' }),
      ],
    };
    mergeChatRows(draft, [serverRow({ deleted_at: '2026-12-02T00:00:01Z' })], new Set(['temp-1']));
    expect(draft.list[0]).toMatchObject({
      deleted_at: '2026-12-02T00:00:02Z', // the optimistic stamp, not the durable one
      deleted_by: 'u1',
      deleted_as: 'author',
    });
  });

  it('a genuinely changed server row still replaces the object (remote edits land)', () => {
    const existing = serverRow();
    const draft = { list: [existing] };
    mergeChatRows(draft, [serverRow({ body: 'remote edit' })], new Set());
    expect(draft.list[0]?.body).toBe('remote edit');
    expect(draft.list[0]).not.toBe(existing); // changed content, new object
  });
});

describe('an answer', () => {
  const quote = { id: 'm0', author: 'Mia', author_id: 'u2', body: 'hi' };

  it('keeps its row while the quote says the same, and gets a new one when it changes', () => {
    const shown = row('m1', { seq: 2, quote });
    const draft = { list: [shown] };
    mergeChatRows(draft, [row('m1', { seq: 2, quote: { ...quote } })], new Set());
    expect(draft.list[0]).toBe(shown);
    const gone = { ...quote, body: '', deleted: true };
    mergeChatRows(draft, [row('m1', { seq: 2, quote: gone })], new Set());
    expect(draft.list[0]?.quote).toEqual(gone);
  });

  it('a saved copy from before quotes reads as a row without one', () => {
    const saved = row('m1', { seq: 2 });
    const draft = { list: [saved] };
    mergeChatRows(draft, [row('m1', { seq: 2, quote: null })], new Set());
    expect(draft.list[0]).toBe(saved);
  });

  it('shows its quote before the database has answered', () => {
    const draft = { list: [row('m0', { seq: 1 })] };
    const payload = {
      tempId: 't1',
      body: 'yes',
      author: 'Me',
      authorId: 'u1',
      avatarUrl: null,
      createdAt: '2026-12-02T00:00:00Z',
      clientOp: 'op1',
      quote,
    };
    addPendingRow(draft, payload);
    addPendingRow(draft, payload);
    expect(draft.list.map((entry) => entry.id)).toEqual(['m0', 't1']);
    expect(draft.list[1]?.quote).toEqual(quote);
  });
});
