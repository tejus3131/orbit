// The #230 scenario composed the way the board chat and the card
// drawer's comment thread compose it: the sync engine driving the
// shared chat merge. A just-posted row must be editable and deletable
// IMMEDIATELY — the provisional client id swaps for the durable one on
// the echo, and an edit/delete inside that window queues behind the
// create instead of sending an id the database has never seen.
import { describe, expect, it } from 'vitest';
import { createRoot, flush } from 'solid-js';

import { createEngine } from './sync';
import { mergeChatRows, type ChatRow } from './chat-rows';

type ChatSnapshot = { list: ChatRow[] };

const EMPTY: ChatSnapshot = { list: [] };

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

/** The create op's id resolutions (#230): the ACK's minted row first,
 *  the retiring echo otherwise — keyed by the temp id the parked
 *  follow-up awaits on. */
const resolvers = (tempId: string, clientOp: string) => ({
  resolveAck: (value: unknown): Record<string, string> => {
    const id = (value as { id?: string } | null | undefined)?.id;
    const resolved: Record<string, string> = {};
    if (id) resolved[tempId] = id;
    return resolved;
  },
  resolveIds: (durable: ChatSnapshot): Record<string, string> => {
    const minted = durable.list.find((entry) => entry.client_op === clientOp);
    const resolved: Record<string, string> = {};
    if (minted) resolved[tempId] = minted.id;
    return resolved;
  },
});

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

function makeHarness(initial: ChatSnapshot) {
  const queue: ChatSnapshot[] = [];
  let wake: (() => void) | undefined;
  async function* fakeStream(): AsyncGenerator<ChatSnapshot> {
    let current = initial;
    while (true) {
      yield current;
      if (queue.length === 0) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
      }
      current = queue.shift() ?? current;
    }
  }
  let engine!: ReturnType<typeof createEngine<ChatSnapshot>>;
  const dispose = createRoot((d) => {
    engine = createEngine<ChatSnapshot>({
      streamSource: () => fakeStream(),
      key: () => 'b1',
      empty: EMPTY,
      clone: (snapshot) => ({ list: snapshot.list.slice() }),
      merge: (draft, snapshot, keep) => {
        mergeChatRows(draft, snapshot.list, keep);
      },
    });
    return d;
  });
  const push = (next: ChatSnapshot) => {
    queue.push(next);
    wake?.();
  };
  return { engine, push, dispose };
}

describe('chat sync (#230)', () => {
  it('post → immediate edit: the row swaps to its durable id, the edit sends it', async () => {
    const h = makeHarness(EMPTY);
    try {
      await settle();
      let ack: ((value: { id: string }) => void) | undefined;
      const editSends: Array<{ resolved: Record<string, string>; resolve: () => void }> = [];
      const tempId = 'temp-1';
      const clientOp = 'op-1';

      h.engine.mutate({
        kind: 'comment-created',
        guards: [tempId],
        tempIds: [tempId],
        apply: (draft) => {
          draft.list.push(row(tempId, { body: 'fresh', client_op: clientOp }));
        },
        send: () =>
          new Promise((resolve) => {
            ack = resolve;
          }),
        ...resolvers(tempId, clientOp),
        echo: (durable) => durable.list.some((entry) => entry.client_op === clientOp),
      });
      flush();
      expect(h.engine.view().list[0]?.id).toBe(tempId);

      // The edit lands inside the provisional window — before the ACK.
      h.engine.mutate({
        kind: 'message-edited',
        guards: [tempId],
        awaits: [tempId],
        apply: (draft) => {
          const target = draft.list.find((entry) => entry.id === tempId);
          if (target) {
            target.body = 'edited';
            target.edited_at = '2026-12-02T00:00:01Z';
          }
        },
        send: (resolved) =>
          new Promise<void>((resolve) => {
            editSends.push({ resolved, resolve });
          }),
        echo: (durable) =>
          durable.list.some((entry) => entry.client_op === clientOp && entry.body === 'edited'),
      });
      flush();
      expect(h.engine.view().list[0]?.body).toBe('edited');
      expect(editSends).toHaveLength(0); // parked behind the create

      // The ACK carries the durable id → the edit sends IT, not the temp id.
      ack!({ id: 'real-1' });
      await settle();
      expect(editSends[0]?.resolved).toEqual({ 'temp-1': 'real-1' });

      // The echo lands with the durable row (pre-edit body): the guarded
      // row swaps identity IN PLACE — no duplicate, no flash, the
      // optimistic edit held.
      h.push({ list: [row('real-1', { body: 'fresh', client_op: clientOp, seq: 1 })] });
      await settle();
      const swapped = h.engine.view().list;
      expect(swapped).toHaveLength(1);
      expect(swapped[0]?.id).toBe('real-1'); // the #230 swap
      expect(swapped[0]?.body).toBe('edited'); // optimistic content held
      expect(swapped[0]?.seq).toBe(1);
      expect(h.engine.isTemp('real-1')).toBe(false);

      // The edit's own echo retires it — post→edit persists immediately.
      editSends[0]!.resolve();
      h.push({ list: [row('real-1', { body: 'edited', client_op: clientOp, seq: 1 })] });
      await settle();
      expect(h.engine.ops()).toHaveLength(0);
      expect(h.engine.view().list[0]?.body).toBe('edited');
    } finally {
      h.dispose();
    }
  });

  it('post → immediate delete: the tombstone swaps ids and persists', async () => {
    const h = makeHarness(EMPTY);
    try {
      await settle();
      let ack: ((value: { id: string }) => void) | undefined;
      const deleteSends: Array<{ resolved: Record<string, string>; resolve: () => void }> = [];
      const tempId = 'temp-1';
      const clientOp = 'op-1';

      h.engine.mutate({
        kind: 'comment-created',
        guards: [tempId],
        tempIds: [tempId],
        apply: (draft) => {
          draft.list.push(row(tempId, { body: 'fresh', client_op: clientOp }));
        },
        send: () =>
          new Promise((resolve) => {
            ack = resolve;
          }),
        ...resolvers(tempId, clientOp),
        echo: (durable) => durable.list.some((entry) => entry.client_op === clientOp),
      });
      flush();

      // The delete lands inside the provisional window.
      h.engine.mutate({
        kind: 'message-deleted',
        guards: [tempId],
        awaits: [tempId],
        apply: (draft) => {
          const target = draft.list.find((entry) => entry.id === tempId);
          if (target) {
            target.body = '';
            target.deleted_at = '2026-12-02T00:00:02Z';
            target.deleted_by = 'u1';
            target.deleted_as = 'author';
          }
        },
        send: (resolved) =>
          new Promise<void>((resolve) => {
            deleteSends.push({ resolved, resolve });
          }),
        echo: (durable) =>
          durable.list.some((entry) => entry.client_op === clientOp && Boolean(entry.deleted_at)),
      });
      flush();
      expect(deleteSends).toHaveLength(0); // parked behind the create

      ack!({ id: 'real-1' });
      await settle();
      expect(deleteSends[0]?.resolved).toEqual({ 'temp-1': 'real-1' });

      // The echo lands with the durable row (undeleted): the guarded
      // tombstone swaps to the durable id and survives the merge.
      h.push({ list: [row('real-1', { body: 'fresh', client_op: clientOp, seq: 1 })] });
      await settle();
      const swapped = h.engine.view().list;
      expect(swapped).toHaveLength(1);
      expect(swapped[0]?.id).toBe('real-1');
      expect(swapped[0]?.deleted_at).toBe('2026-12-02T00:00:02Z');

      // The delete's echo carries the server-stamped trail.
      deleteSends[0]!.resolve();
      h.push({
        list: [
          row('real-1', {
            body: '',
            client_op: clientOp,
            seq: 1,
            deleted_at: '2026-12-02T00:00:03Z',
            deleted_by: 'u1',
            deleted_as: 'author',
          }),
        ],
      });
      await settle();
      expect(h.engine.ops()).toHaveLength(0);
      expect(h.engine.view().list[0]?.deleted_at).toBe('2026-12-02T00:00:03Z');
    } finally {
      h.dispose();
    }
  });

  it('an edit AFTER the swap sends the durable id the retirement resolved', async () => {
    const h = makeHarness(EMPTY);
    try {
      await settle();
      let ack: (() => void) | undefined;
      const editSends: Array<Record<string, string>> = [];
      const tempId = 'temp-1';
      const clientOp = 'op-1';

      h.engine.mutate({
        kind: 'comment-created',
        guards: [tempId],
        tempIds: [tempId],
        apply: (draft) => {
          draft.list.push(row(tempId, { body: 'fresh', client_op: clientOp }));
        },
        send: () =>
          new Promise<void>((resolve) => {
            ack = resolve;
          }),
        resolveIds: (durable) => {
          const minted = durable.list.find((entry) => entry.client_op === clientOp);
          const resolved: Record<string, string> = {};
          if (minted) resolved[tempId] = minted.id;
          return resolved;
        },
        echo: (durable) => durable.list.some((entry) => entry.client_op === clientOp),
      });
      flush();
      // No follow-up yet: the unguarded temp row drops for its durable
      // twin on the echo (the pre-#230 swap, still in force).
      ack!();
      h.push({ list: [row('real-1', { body: 'fresh', client_op: clientOp, seq: 1 })] });
      await settle();
      expect(h.engine.view().list[0]?.id).toBe('real-1');
      expect(h.engine.ops()).toHaveLength(0);

      // An edit captured under the STALE temp id (an editor left open
      // across the swap) still resolves to the durable id.
      h.engine.mutate({
        kind: 'message-edited',
        guards: [tempId],
        awaits: [tempId],
        apply: (draft) => {
          const target = draft.list.find((entry) => entry.client_op === clientOp);
          if (target) target.body = 'edited';
        },
        send: (resolved) => {
          editSends.push(resolved);
          return Promise.resolve();
        },
        echo: (durable) =>
          durable.list.some((entry) => entry.client_op === clientOp && entry.body === 'edited'),
      });
      flush();
      expect(editSends).toEqual([{ 'temp-1': 'real-1' }]);
    } finally {
      h.dispose();
    }
  });
});
