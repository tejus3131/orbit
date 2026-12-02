// The chat-row merge (#230): every ordering edge of the provisional→
// durable identity swap, pinned here so the board chat and the card
// drawer's comment thread can share one implementation. Pure inputs —
// no engine, no Solid.
import { describe, expect, it } from 'vitest';

import { mergeChatRows, type ChatRow } from './chat-rows';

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
});
