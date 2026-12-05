// The public offline queue API (#256): the exact contract a queue panel
// (and any future surface) reads — listQueue, subscribeQueue,
// cancelQueued with its dependents, dependentsOf, retryQueued. The
// outbox backend is an isolated in-memory double (the IndexedDB path
// is the same contract over a different backend); the app-wide drainer
// is stubbed — its cross-screen journey is e2e's, this suite pins the
// API's shapes, scoping and refusal semantics.
//
// Every wait is content-based (an id appears): the module's snapshot
// lives across tests in the file, so lengths are never the signal, and
// each test's record ids carry their own prefix.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';

// mountOfflineQueue mounts the drainer; its sends are not under test
// here. The stub keeps the suite on the queue contract, no server.
vi.mock('./outbox-drainer', () => ({
  createOutboxDrainer: () => ({ kick: () => {} }),
}));

import {
  cancelQueued,
  dependentsOf,
  listQueue,
  mountOfflineQueue,
  retryQueued,
  subscribeQueue,
  type QueuedAction,
} from './offline-queue';
import {
  QueuedTransportError,
  claimAuthor,
  hasLiveAuthor,
  isSending,
  trackAuthorSend,
} from './outbox-authors';
import {
  __setOutboxBackend,
  outboxEnqueue,
  outboxListAll,
  type OutboxRecord,
} from './outbox-store';

/** The isolated in-memory backend (fresh per test). */
function memoryBackend() {
  const rows: OutboxRecord[] = [];
  return {
    async all(userId: string) {
      return rows.filter((row) => row.userId === userId);
    },
    async add(record: OutboxRecord) {
      const index = rows.findIndex((row) => row.id === record.id && row.userId === record.userId);
      if (index >= 0) rows[index] = record;
      else rows.push(record);
    },
    async addMany(records: OutboxRecord[]) {
      for (const record of records) await this.add(record);
    },
    async delete(userId: string, id: string) {
      const index = rows.findIndex((row) => row.id === id && row.userId === userId);
      if (index >= 0) rows.splice(index, 1);
    },
    async purge(userId: string) {
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].userId === userId) rows.splice(i, 1);
      }
    },
  };
}

/** Seed records as if a previous session queued them. */
async function seed(...records: (Partial<OutboxRecord> & Pick<OutboxRecord, 'id' | 'kind'>)[]) {
  for (const record of records) {
    await outboxEnqueue({
      userId: 'u1',
      boardId: 'b1',
      payload: {},
      enqueuedAt: Date.now(),
      attempts: 0,
      summary: `Change ${record.id}`,
      ...record,
    } as OutboxRecord);
  }
}

/** Resolve once the cached snapshot holds `id` — content-based, so a
 *  stale snapshot from an earlier test can never fool it (or satisfy
 *  it: the id belongs to this test's fresh backend). */
function freshQueue(
  id: string,
  ready?: (queue: QueuedAction[]) => boolean,
): Promise<QueuedAction[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error(`the queue snapshot never reached ${id}`));
    }, 2000);
    // subscribeQueue calls the listener synchronously INSIDE itself —
    // the snapshot may already satisfy the condition right there, so
    // unsubscribing must defer (the binding is assigned only after
    // subscribeQueue returns).
    const unsubscribe = subscribeQueue((queue) => {
      if (queue.some((action) => action.id === id) && (!ready || ready(queue))) {
        clearTimeout(timer);
        resolve([...queue]);
        setTimeout(() => unsubscribe(), 0);
      }
    });
  });
}

describe('the public offline queue API (#256)', () => {
  let dispose: (() => void) | undefined;

  beforeEach(() => {
    __setOutboxBackend(memoryBackend());
    // mountOfflineQueue wires the session user (and mounts the stubbed
    // drainer); its createEffect needs a reactive root.
    dispose = createRoot((root) => {
      mountOfflineQueue(() => 'u1');
      return root;
    });
  });
  afterEach(() => {
    dispose?.();
    vi.restoreAllMocks();
  });

  it("listQueue shows the user's queue, in enqueue order, in the public shape", async () => {
    await seed(
      { id: 'lq-move', kind: 'move-card', summary: 'Move #12 “Fix login” to “Done”' },
      {
        id: 'lq-rename',
        kind: 'update-card',
        summary: 'Rename #12',
        state: 'failed',
        reason: 'Someone else changed this card',
      },
      {
        id: 'lq-comment',
        kind: 'comment-created',
        summary: 'Comment on #12',
        state: 'conflict',
        reason: 'That card no longer exists',
      },
      // Another user's records are never this queue's to show.
      { id: 'lq-theirs', kind: 'move-card', userId: 'u2', summary: 'Someone else’s change' },
    );
    await freshQueue('lq-comment');
    const queue = listQueue();
    expect(queue.map((action) => action.id)).toEqual(['lq-move', 'lq-rename', 'lq-comment']);
    expect(queue[0]).toEqual({
      id: 'lq-move',
      kind: 'move-card',
      summary: 'Move #12 “Fix login” to “Done”',
      enqueuedAt: expect.any(Number),
      boardId: 'b1',
      state: 'waiting',
    });
    expect(queue[1].state).toBe('failed');
    expect(queue[1].reason).toBe('Someone else changed this card');
    expect(queue[2].state).toBe('conflict');
    expect(queue[2].reason).toBe('That card no longer exists');
  });

  it('subscribeQueue hears enqueues — the store change pokes a refresh', async () => {
    await seed({ id: 'sq-new', kind: 'create-card', summary: 'Create card “Offline”' });
    const queue = await freshQueue('sq-new');
    const seen = queue.filter((action) => action.id === 'sq-new');
    expect(seen).toHaveLength(1);
    expect(seen[0].state).toBe('waiting');
    expect(seen[0].summary).toBe('Create card “Offline”');
  });

  it('dependentsOf walks the temp-id chain — exactly what cancelQueued removes', async () => {
    await seed(
      // A list create mints a temp list id…
      { id: 'd-list', kind: 'create-list', payload: { kind: 'create-list', tempId: 'tl' } },
      // …the card create awaits it and mints its own temp card id…
      {
        id: 'd-card',
        kind: 'create-card',
        payload: { kind: 'create-card', tempId: 'tc', awaitsList: 'tl' },
      },
      // …and the comment awaits the temp card id.
      {
        id: 'd-comment',
        kind: 'comment-created',
        payload: { kind: 'comment-created', cardId: 'tc', awaitsCard: 'tc' },
      },
      { id: 'd-alone', kind: 'move-card', payload: { kind: 'move-card', cardId: 'durable-1' } },
    );
    await freshQueue('d-comment');
    expect(dependentsOf('d-list').sort()).toEqual(['d-card', 'd-comment']);
    expect(dependentsOf('d-card')).toEqual(['d-comment']);
    expect(dependentsOf('d-comment')).toEqual([]);
    expect(dependentsOf('d-alone')).toEqual([]);
    expect(dependentsOf('missing')).toEqual([]);
  });

  it('a comment on a card still queued depends on its create, by temp id or create stamp', async () => {
    await seed(
      {
        id: 'k-card',
        kind: 'create-card',
        payload: { tempId: 'tmp-k', listId: 'l1', clientOp: 'stamp-k' },
      },
      { id: 'k-by-id', kind: 'comment-created', payload: { cardId: 'tmp-k' } },
      {
        id: 'k-by-stamp',
        kind: 'comment-created',
        payload: { cardId: 'other-temp', cardClientOp: 'stamp-k' },
      },
      { id: 'k-move', kind: 'move-card', payload: { cardId: 'tmp-k', listId: 'l2' } },
      { id: 'k-other', kind: 'comment-created', payload: { cardId: 'c-durable' } },
    );
    await freshQueue('k-other');
    expect(dependentsOf('k-card').sort()).toEqual(['k-by-id', 'k-by-stamp', 'k-move']);
    expect(dependentsOf('k-by-id')).toEqual([]);
  });

  it('cancelQueued removes the op and its dependents — and nothing else', async () => {
    await seed(
      { id: 'c-list', kind: 'create-list', payload: { kind: 'create-list', tempId: 'tl2' } },
      {
        id: 'c-card',
        kind: 'create-card',
        payload: { kind: 'create-card', tempId: 'tc2', awaitsList: 'tl2' },
      },
      {
        id: 'c-comment',
        kind: 'comment-created',
        payload: { kind: 'comment-created', cardId: 'tc2', awaitsCard: 'tc2' },
      },
      { id: 'c-keep', kind: 'move-card', payload: { kind: 'move-card', cardId: 'durable-2' } },
    );
    await freshQueue('c-comment');
    const { removed } = await cancelQueued('c-list');
    expect(removed.sort()).toEqual(['c-card', 'c-comment', 'c-list']);
    // The store holds only the untouched op.
    const left = await outboxListAll('u1');
    expect(left.map((record) => record.id)).toEqual(['c-keep']);
  });

  it('retryQueued clears the refusal; applyAnyway drops the captured expected state', async () => {
    await seed(
      {
        id: 'r-plain',
        kind: 'update-card',
        state: 'failed',
        reason: 'Someone else changed this card',
        expected: { title: 'Old title' },
        payload: { kind: 'update-card', cardId: 'c1', title: 'New title' },
      },
      {
        id: 'r-force',
        kind: 'update-card',
        state: 'conflict',
        reason: 'Someone else changed this card',
        expected: { title: 'Old title' },
        payload: { kind: 'update-card', cardId: 'c2', title: 'New title' },
      },
    );
    await freshQueue('r-force');

    // A plain retry clears the refusal but keeps the conflict guard.
    await retryQueued('r-plain');
    const stored = await outboxListAll('u1');
    const retried = stored.find((record) => record.id === 'r-plain');
    expect(retried?.state).toBeUndefined();
    expect(retried?.reason).toBeUndefined();
    expect(retried?.expected).toEqual({ title: 'Old title' });

    // applyAnyway (#257): the op applies whatever the server now holds.
    await retryQueued('r-force', { applyAnyway: true });
    const forced = (await outboxListAll('u1')).find((record) => record.id === 'r-force');
    expect(forced?.state).toBeUndefined();
    expect(forced?.expected).toBeUndefined();

    // The panel sees both waiting again.
    const queue = await freshQueue('r-force', (seen) =>
      seen.every((action) => action.state === 'waiting'),
    );
    expect(queue.map((action) => action.id)).toEqual(['r-plain', 'r-force']);
  });
});

// ── the author-send wrapper's refusal verdicts (#251 vs #256) ──────────────
// Every queue-backed surface (the dashboard's board create/delete, the
// chat panels, the drawer comments) wraps its dispatch in
// trackAuthorSend: these pin which refusals mark the record failed and
// which keep it waiting for the sign-in round trip.
describe('trackAuthorSend (#251)', () => {
  beforeEach(() => {
    __setOutboxBackend(memoryBackend());
  });

  it('a session refusal keeps the record waiting — never marked failed', async () => {
    await seed({ id: 'tas-auth', kind: 'board-created' });
    // The wire shape of a refused session over a server function: only
    // the error's properties survive the round-trip (#251).
    const refusal = {
      name: 'AuthRequiredError',
      code: 'AUTH_REQUIRED',
      message: 'Sign in first',
      status: 401,
    };
    claimAuthor('tas-auth');
    const send = trackAuthorSend({
      userId: () => 'u1',
      opId: 'tas-auth',
      send: () => Promise.reject(refusal),
    });
    await expect(send()).rejects.toMatchObject({ message: 'Sign in first' });
    // The record stays WAITING: no refusal state, no reason — the
    // sign-in round trip re-sends it, exactly as the board outbox and
    // the app drainer already keep theirs. The claim releases like any
    // refusal's: a drain may re-adopt the record.
    const [record] = await outboxListAll('u1');
    expect(record?.state).toBeUndefined();
    expect(record?.reason).toBeUndefined();
    expect(hasLiveAuthor('tas-auth')).toBe(false);
  });

  it('a fresh action’s refusal is the screen’s alone — the record never enters the queue (#267 rule 1)', async () => {
    await seed({ id: 'tas-refuse', kind: 'board-created' });
    const send = trackAuthorSend({
      userId: () => 'u1',
      opId: 'tas-refuse',
      send: () => Promise.reject(new Error('The workspace is full')),
    });
    await expect(send()).rejects.toThrow('The workspace is full');
    // One place per failure: the surface's own failure line owns it —
    // the durable queue never hears about the change.
    expect(await outboxListAll('u1')).toHaveLength(0);
    expect(hasLiveAuthor('tas-refuse')).toBe(false);
  });

  it('a queued change’s later refusal is the queue panel’s alone — the record keeps the plain reason (#267 rule 3)', async () => {
    await seed({ id: 'tas-requeue', kind: 'board-created' });
    const send = trackAuthorSend({
      userId: () => 'u1',
      opId: 'tas-requeue',
      send: () => Promise.reject(new Error('The workspace is full')),
      // The change already waited in the queue (a park, or a replay).
      requeued: () => true,
    });
    await expect(send()).rejects.toThrow('The workspace is full');
    const [record] = await outboxListAll('u1');
    expect(record?.state).toBe('failed');
    expect(record?.reason).toBe('The workspace is full');
  });

  // #270 — the mid-send drop flake, deterministic: the queue snapshot
  // derives 'sending' live from the in-flight set, but only store
  // changes poke its refresh. A send that parks (the fetch aborts,
  // e2e/support/network.ts's dropMidSend) makes NO store change for the
  // unmarked kinds — so the snapshot froze at 'sending' and the queue
  // panel's Cancel (hidden while 'sending') never reappeared.
  it('a mid-send drop parks the row back to waiting — the panel’s Cancel reappears (#270)', async () => {
    await seed({
      id: 'ms-card',
      kind: 'create-card',
      payload: { kind: 'create-card', tempId: 't-ms' },
    });
    // The enqueue poke's refresh has run: the row reads waiting.
    await freshQueue('ms-card');
    claimAuthor('ms-card');
    let rejectSend: ((error: unknown) => void) | undefined;
    const send = trackAuthorSend({
      userId: () => 'u1',
      opId: 'ms-card',
      // The dispatch holds on the wire until the drop.
      send: () => new Promise((_, reject) => (rejectSend = reject)),
    });
    const inFlight = send();
    // A store change while the dispatch is on the wire: the refresh it
    // pokes must see the row sending — the state the snapshot then
    // holds when the drop lands.
    await seed({ id: 'ms-other', kind: 'move-card' });
    const sending = await freshQueue(
      'ms-card',
      (queue) => queue.find((action) => action.id === 'ms-card')?.state === 'sending',
    ).catch((error) => {
      throw new Error(`the on-wire refresh never saw 'sending': ${String(error.message)}`);
    });
    expect(sending.find((action) => action.id === 'ms-card')?.state).toBe('sending');
    // The connection drops mid-send: the fetch rejects with the abort
    // shape ("Failed to fetch" — the tracker's verdict may lag the
    // failure, so the shape alone must classify it) and the outbox
    // parks the record.
    rejectSend?.(new TypeError('Failed to fetch'));
    await expect(inFlight).rejects.toBeInstanceOf(QueuedTransportError);
    // The in-flight entry is gone…
    expect(isSending('ms-card')).toBe(false);
    // …and the row must come back as waiting — Cancel visible again.
    // On the bug the snapshot froze at 'sending' forever.
    const queue = await freshQueue(
      'ms-card',
      (seen) => seen.find((action) => action.id === 'ms-card')?.state === 'waiting',
    );
    expect(queue.find((action) => action.id === 'ms-card')?.state).toBe('waiting');
  });
});
