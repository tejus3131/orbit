// The persisted-outbox controller (#144, ADR-0023): enqueue → rehydrate
// → ordered drain under a Web Lock → resolve. The outbox backend is an
// isolated in-memory double (the IndexedDB path is the same contract
// over a different backend); the sends are fakes, so the suite pins
// the QUEUE behavior, not the server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, flush } from 'solid-js';

import { createBoardEngine } from './sync';
import type { BoardSnapshot, CardView, ListRow } from './boards';
import { createBoardOutbox, type CardSends, type LockManagerLike } from './board-outbox';
import { __setOutboxBackend, type OutboxRecord } from './outbox-store';

// ── fixtures (the sync suite's shapes, local to keep this file
// self-contained) ─────────────────────────────────────────────────────────

const lists = (): ListRow[] => [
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
  {
    id: 'l2',
    board_id: 'b1',
    name: 'Doing',
    position: 2,
    created_at: '',
    client_op: null,
    description: '',
    deleted_at: null,
    deleted_by: null,
    column_id: 'col',
    resolves_cards: false,
  },
];

const card = (
  id: string,
  listId: string,
  position: number,
  title = id,
  clientOp: string | null = null,
): CardView => ({
  id,
  board_id: 'b1',
  list_id: listId,
  title,
  description: '',
  position,
  created_by: 'u1',
  created_at: '',
  updated_at: '',
  client_op: clientOp,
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
});

const snapshot = (cards: CardView[]): BoardSnapshot => ({
  board: {
    id: 'b1',
    name: 'Board',
    created_by: 'u1',
    workspace_id: '',
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: lists(),
  cards,
  revision: 1,
  myAccess: null,
  denied: false,
});

const EMPTY: BoardSnapshot = {
  board: {
    id: '',
    name: '',
    created_by: '',
    workspace_id: '',
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: [],
  cards: [],
  revision: 0,
  myAccess: null,
  denied: false,
};

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

// ── the fake Web Lock: one exclusive holder at a time, queued after ──────

function fakeLocks(): LockManagerLike {
  let held = false;
  const waiting: (() => void)[] = [];
  const release = () => {
    held = false;
    const next = waiting.shift();
    if (next) next();
  };
  return {
    async request(_name, _options, callback) {
      if (held) {
        await new Promise<void>((resolve) => waiting.push(resolve));
      }
      held = true;
      try {
        await callback();
      } finally {
        release();
      }
    },
  };
}

// ── the harness: a board engine + the controller over a fake stream ─────

/** The injected sends, wrapped to count calls (typed as CardSends so
 *  the harness plugs straight into the controller). */
function countingSends(overrides: Partial<CardSends> = {}): CardSends & {
  counts: Record<keyof CardSends, number>;
} {
  const counts: Record<keyof CardSends, number> = {
    createCard: 0,
    moveCard: 0,
    updateCard: 0,
    resolveCard: 0,
    unresolveCard: 0,
    createList: 0,
    updateList: 0,
    deleteList: 0,
    updateBoard: 0,
    addComment: 0,
  };
  const wrap = <K extends keyof CardSends>(key: K, fallback: CardSends[K]) => {
    const injected = overrides[key] as CardSends[K] | undefined;
    const impl = (injected ?? fallback) as (...args: unknown[]) => Promise<unknown>;
    return (async (...args: unknown[]) => {
      counts[key] += 1;
      return impl(...args);
    }) as CardSends[K];
  };
  return {
    createCard: wrap('createCard', (async () => 'real-1') as CardSends['createCard']),
    moveCard: wrap('moveCard', (async () => undefined) as CardSends['moveCard']),
    updateCard: wrap('updateCard', (async () => undefined) as CardSends['updateCard']),
    resolveCard: wrap('resolveCard', (async () => undefined) as CardSends['resolveCard']),
    unresolveCard: wrap('unresolveCard', (async () => undefined) as CardSends['unresolveCard']),
    createList: wrap('createList', (async () => undefined) as CardSends['createList']),
    updateList: wrap('updateList', (async () => undefined) as CardSends['updateList']),
    deleteList: wrap('deleteList', (async () => undefined) as CardSends['deleteList']),
    updateBoard: wrap('updateBoard', (async () => undefined) as CardSends['updateBoard']),
    addComment: wrap('addComment', (async () => undefined) as CardSends['addComment']),
    counts,
  };
}

function makeHarness(options: {
  initial: BoardSnapshot;
  userId?: string;
  locks?: LockManagerLike;
  sends?: Partial<CardSends>;
}) {
  const queue: BoardSnapshot[] = [];
  let wake: (() => void) | undefined;
  async function* fakeStream(): AsyncGenerator<BoardSnapshot> {
    let current = options.initial;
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
  const sends = countingSends(options.sends);
  let engine!: ReturnType<typeof createBoardEngine>;
  let outbox!: ReturnType<typeof createBoardOutbox>;
  const dispose = createRoot((d) => {
    engine = createBoardEngine(fakeStream, () => 'b1', EMPTY);
    outbox = createBoardOutbox({
      engine,
      view: engine.view,
      boardId: () => 'b1',
      userId: () => options.userId ?? 'u1',
      sends,
      ...(options.locks ? { locks: options.locks } : {}),
    });
    return d;
  });
  return {
    engine,
    outbox,
    sends,
    dispose,
    push: (next: BoardSnapshot) => {
      queue.push(next);
      if (wake) {
        const w = wake;
        wake = undefined;
        w();
      }
    },
  };
}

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

/** Seed records into the CURRENT backend as if a previous session
 *  queued them — the reload path's starting state. */
async function seed(...records: (Partial<OutboxRecord> & Pick<OutboxRecord, 'id' | 'kind'>)[]) {
  const { outboxEnqueue } = await import('./outbox-store');
  for (const record of records) {
    await outboxEnqueue({
      userId: 'u1',
      boardId: 'b1',
      payload: {},
      enqueuedAt: Date.now(),
      attempts: 0,
      ...record,
    } as OutboxRecord);
  }
}

const listRecords = async () => {
  const { outboxList } = await import('./outbox-store');
  return outboxList('u1', 'b1');
};

describe('the persisted outbox (#144)', () => {
  beforeEach(() => {
    __setOutboxBackend(memoryBackend());
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('an offline edit queues: it parks instead of failing, and survives a reload', async () => {
    // The send fails at the transport level: no server was reached.
    const first = makeHarness({
      initial: snapshot([card('c1', 'l1', 1)]),
      sends: {
        updateCard: async () => {
          throw new TypeError('Failed to fetch');
        },
      },
    });
    try {
      await settle();
      const spec = first.outbox.spec(
        { kind: 'update-card', cardId: 'c1', title: 'Offline edit' },
        () => first.sends.updateCard('c1', { title: 'Offline edit' }, null),
        'op-1',
      );
      first.engine.mutate(spec, 'op-1');
      await settle();
      // Parked, not failed: the edit is still applied and pending.
      expect(first.engine.failed()).toHaveLength(0);
      expect(first.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Offline edit');
      expect((await listRecords()).map((r) => r.id)).toEqual(['op-1']);
      // THE RELOAD: this engine and controller die; a fresh boot comes
      // up over the same durable queue, still offline.
      first.dispose();
      let online = false;
      const second = makeHarness({
        initial: snapshot([card('c1', 'l1', 1)]),
        sends: {
          updateCard: async () => {
            if (!online) throw new TypeError('Failed to fetch');
          },
        },
      });
      try {
        await settle();
        // Rehydrated: re-applied optimistically, visibly pending; the
        // drain's boot attempt parked again (still offline).
        expect(second.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Offline edit');
        expect(second.engine.failed()).toHaveLength(0);
        expect(second.engine.ops().map((op) => op.id)).toEqual(['op-1']);
        // Reconnect: the drain re-sends, the ACK deletes the record,
        // the echo retires the op — applied exactly once.
        online = true;
        second.outbox.kick();
        await settle();
        const attempts = second.sends.counts.updateCard;
        expect(attempts).toBeGreaterThanOrEqual(1); // parked boot attempt + the landing one
        expect(await listRecords()).toHaveLength(0);
        second.push(snapshot([card('c1', 'l1', 1, 'Offline edit')]));
        await settle();
        expect(second.engine.ops()).toHaveLength(0);
        expect(second.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Offline edit');
      } finally {
        second.dispose();
      }
    } finally {
      first.dispose();
    }
  });

  it('an expired session fails the op but keeps its record for after sign-in (#251)', async () => {
    // The session the server positively refused: the wire shape a
    // refused send carries (a 500 envelope around the safe-marked
    // error). The op must FAIL — never park, never re-send forever —
    // but the queued change is kept for the sign-in round trip.
    const expired = { name: 'AuthRequiredError', message: 'Sign in first', status: 500 };
    const first = makeHarness({
      initial: snapshot([card('c1', 'l1', 1)]),
      sends: { updateCard: () => Promise.reject(expired) },
    });
    try {
      await settle();
      const spec = first.outbox.spec(
        { kind: 'update-card', cardId: 'c1', title: 'Renamed while away' },
        () => first.sends.updateCard('c1', { title: 'Renamed while away' }, null),
        'op-expired',
      );
      first.engine.mutate(spec, 'op-expired');
      await settle();
      // Failed at once (the tray tells the user to sign in) — the edit
      // reverted to the durable state, and it is NOT retrying on its
      // own: the auth failure is terminal, not a transport blip.
      expect(first.engine.failed().length).toBe(1);
      expect(first.engine.failed()[0].error).toBe('Sign in first');
      expect(first.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('c1');
      // …but nothing purged the queue: an expired session keeps the
      // write (only an explicit sign-out does), so the sign-in round
      // trip finds it.
      expect((await listRecords()).map((r) => r.id)).toEqual(['op-expired']);

      // The sign-in round trip is a fresh boot over the same durable
      // queue, as the same user: the drain re-sends the kept change,
      // the ack clears the record, the echo retires the op.
      first.dispose();
      const second = makeHarness({ initial: snapshot([card('c1', 'l1', 1)]) });
      try {
        await settle();
        expect(second.sends.counts.updateCard).toBeGreaterThanOrEqual(1);
        expect(await listRecords()).toHaveLength(0);
        second.push(snapshot([card('c1', 'l1', 1, 'Renamed while away')]));
        await settle();
        expect(second.engine.ops()).toHaveLength(0);
        expect(second.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe(
          'Renamed while away',
        );
      } finally {
        second.dispose();
      }
    } finally {
      first.dispose();
    }
  });

  it('the wire shape of a session refusal keeps the record too (#251)', async () => {
    // Over the RPC the error arrives reconstructed as a plain object —
    // the NAME does not survive the round-trip; the safe-marked MESSAGE
    // is the documented signal (auth-required.ts). The refusal must
    // still read as "the session, not the change": the record waits for
    // sign-in instead of surfacing as a failed change.
    const wire = { message: 'Sign in first', status: 500 };
    const h = makeHarness({
      initial: snapshot([card('c1', 'l1', 1)]),
      sends: { updateCard: () => Promise.reject(wire) },
    });
    try {
      await settle();
      const spec = h.outbox.spec(
        { kind: 'update-card', cardId: 'c1', title: 'Renamed while away' },
        () => h.sends.updateCard('c1', { title: 'Renamed while away' }, null),
        'op-wire',
      );
      h.engine.mutate(spec, 'op-wire');
      await settle();
      const kept = await listRecords();
      expect(kept.map((r) => r.id)).toEqual(['op-wire']);
      expect(kept[0]?.state).toBeUndefined();
    } finally {
      h.dispose();
    }
  });

  it('a second offline change to the same card never drops the first', async () => {
    let online = false;
    const offline = async () => {
      if (!online) throw new TypeError('Failed to fetch');
    };
    const h = makeHarness({
      initial: snapshot([card('c1', 'l1', 1)]),
      sends: { updateCard: offline, moveCard: offline },
    });
    try {
      await settle();
      const run = async (opId: string, payload: Parameters<typeof h.outbox.spec>[0]) => {
        const send =
          payload.kind === 'move-card'
            ? () => h.sends.moveCard('c1', 'l2', 2)
            : () => h.sends.updateCard('c1', {}, null);
        h.engine.mutate(h.outbox.spec(payload, send, opId), opId);
        await settle();
      };
      await run('op-title', { kind: 'update-card', cardId: 'c1', title: 'Renamed' });
      await run('op-move', { kind: 'move-card', cardId: 'c1', listId: 'l2', position: 2 });
      await run('op-priority', { kind: 'update-card', cardId: 'c1', priority: 'high' });
      // A teammate's relayed change to the same card drops none of them.
      h.engine.applyRemote(
        { kind: 'update-card', guards: ['card:c1'], apply: () => {}, echo: () => false },
        'op-peer',
      );
      await settle();
      expect((await listRecords()).map((r) => r.id)).toEqual([
        'op-title',
        'op-move',
        'op-priority',
      ]);

      // Back online: ONE kick drains all three, even though each parked
      // once already in this session.
      online = true;
      h.outbox.kick();
      await settle();
      await settle();
      expect(await listRecords()).toEqual([]);
      expect(h.sends.counts.updateCard).toBe(4);
      expect(h.sends.counts.moveCard).toBe(2);
    } finally {
      h.dispose();
    }
  });

  it('a newer change to the same field replaces the queued one', async () => {
    let online = false;
    const patches: Record<string, unknown>[] = [];
    const h = makeHarness({
      initial: snapshot([card('c1', 'l1', 1)]),
      sends: {
        updateCard: async (_id, patch) => {
          if (!online) throw new TypeError('Failed to fetch');
          patches.push(patch as Record<string, unknown>);
        },
      },
    });
    try {
      await settle();
      for (const [opId, title] of [
        ['op-a', 'First'],
        ['op-b', 'Second'],
      ]) {
        const spec = h.outbox.spec(
          { kind: 'update-card', cardId: 'c1', title },
          () => h.sends.updateCard('c1', { title }, null),
          opId,
        );
        h.engine.mutate(spec, opId);
        await settle();
      }
      expect((await listRecords()).map((r) => r.id)).toEqual(['op-b']);
      // #145 — the drain re-sends only the newest intent: the dropped
      // rename's captured value ('First') never leaves the queue, so
      // the field's latest queued edit is what the server takes.
      online = true;
      h.outbox.kick();
      await settle();
      await settle();
      expect(await listRecords()).toEqual([]);
      expect(patches).toEqual([{ title: 'Second' }]);
    } finally {
      h.dispose();
    }
  });

  it('a re-send after a second field edit carries the first field’s own latest value (#145)', async () => {
    // The narrowed #145 case: a rename parked awaiting retry while a
    // second field of the SAME card enqueues. The rename's re-send must
    // carry its own captured title — the field's latest queued value —
    // and the description edit must ride its own op, in queue order.
    let online = false;
    const patches: Record<string, unknown>[] = [];
    const h = makeHarness({
      initial: snapshot([card('c1', 'l1', 1)]),
      sends: {
        updateCard: async (_id, patch) => {
          if (!online) throw new TypeError('Failed to fetch');
          patches.push(patch as Record<string, unknown>);
        },
      },
    });
    try {
      await settle();
      const run = (
        opId: string,
        payload: Parameters<typeof h.outbox.spec>[0],
        expected: unknown,
      ) => {
        const spec = h.outbox.spec(
          payload,
          () => h.sends.updateCard('c1', {}, null),
          opId,
          expected,
        );
        h.engine.mutate(spec, opId);
      };
      run('op-title', { kind: 'update-card', cardId: 'c1', title: 'Renamed' }, { title: 'c1' });
      await settle(); // the rename parks (offline)
      run(
        'op-desc',
        { kind: 'update-card', cardId: 'c1', description: 'Detail' },
        { description: '' },
      );
      await settle(); // the description parks behind it
      // Field-scoped supersede: the second field edit never drops the
      // queued rename — both records wait.
      expect((await listRecords()).map((r) => r.id)).toEqual(['op-title', 'op-desc']);
      online = true;
      h.outbox.kick();
      await settle();
      await settle();
      expect(await listRecords()).toEqual([]);
      // The re-sends go from the records (fromRecord → sendFor): the
      // rename carries 'Renamed' and nothing of the description, the
      // description carries 'Detail' and nothing of the rename — per
      // ADR-0022, last-writer-wins BY FIELD.
      expect(patches).toEqual([{ title: 'Renamed' }, { description: 'Detail' }]);
    } finally {
      h.dispose();
    }
  });

  it('changes made offline send what the server had, not the optimistic values (#257)', async () => {
    let online = false;
    const seenBy: unknown[] = [];
    const h = makeHarness({
      initial: snapshot([card('c1', 'l1', 1)]),
      sends: {
        updateCard: async (_id, _patch, _clientOp, expected) => {
          if (!online) throw new TypeError('Failed to fetch');
          seenBy.push(expected);
        },
      },
    });
    try {
      await settle();
      // Renamed twice while offline; the page stays open throughout.
      for (const [opId, title, before] of [
        ['op-a', 'First', 'c1'],
        ['op-b', 'Second', 'First'],
      ]) {
        const spec = h.outbox.spec(
          { kind: 'update-card', cardId: 'c1', title },
          () => h.sends.updateCard('c1', { title }, null),
          opId,
          { title: before },
        );
        h.engine.mutate(spec, opId);
        await settle();
      }
      online = true;
      h.outbox.kick();
      await settle();
      await settle();
      expect(seenBy).toEqual([{ title: 'c1' }]);
    } finally {
      h.dispose();
    }
  });

  it('an offline create and its edit both send after a reload', async () => {
    await seed(
      {
        id: 'op-create',
        kind: 'create-card',
        payload: {
          kind: 'create-card',
          tempId: 'temp-1',
          listId: 'l1',
          title: 'New card',
          position: 2,
          clientOp: 'stamp-1',
        },
      },
      {
        id: 'op-edit',
        kind: 'update-card',
        payload: {
          kind: 'update-card',
          cardId: 'temp-1',
          awaitsCard: 'temp-1',
          clientOp: 'stamp-1',
          title: 'Edited offline',
        },
      },
    );
    const h = makeHarness({ initial: snapshot([card('c1', 'l1', 1)]) });
    try {
      await settle();
      await settle();
      await settle();
      expect(h.sends.counts.createCard).toBe(1);
      expect(h.sends.counts.updateCard).toBe(1);
      expect(await listRecords()).toEqual([]);
    } finally {
      h.dispose();
    }
  });

  it('the drain is ordered: replayed ops send in queue order, one at a time', async () => {
    // A previous session queued two creates (the reload path's start).
    await seed(
      {
        id: 'op-a',
        kind: 'create-card',
        payload: {
          kind: 'create-card',
          tempId: 't1',
          listId: 'l1',
          title: 'First',
          position: 1,
          clientOp: 'k1',
        },
      },
      {
        id: 'op-b',
        kind: 'create-card',
        payload: {
          kind: 'create-card',
          tempId: 't2',
          listId: 'l1',
          title: 'Second',
          position: 2,
          clientOp: 'k2',
        },
      },
    );
    const order: string[] = [];
    let gate: (() => void) | undefined;
    const h = makeHarness({
      initial: snapshot([]),
      sends: {
        createCard: async (_listId: string, title: string) => {
          await new Promise<void>((resolve) => {
            gate = resolve;
          });
          order.push(title);
          return title === 'First' ? 'real-1' : 'real-2';
        },
      },
    });
    try {
      await settle();
      // Both rehydrated as pending; the drain sent the FIRST and is
      // waiting on its settle before the second (queue order).
      expect(h.sends.counts.createCard).toBe(1);
      expect(order).toEqual([]); // in flight, not landed yet
      gate?.();
      await settle();
      // The first landed; the second dispatched only now.
      expect(order).toEqual(['First']);
      expect(h.sends.counts.createCard).toBe(2);
      gate?.();
      await settle();
      expect(order).toEqual(['First', 'Second']);
      // Both ACKed: both records are gone; the echoes retire the ops.
      expect(await listRecords()).toHaveLength(0);
      h.push(
        snapshot([card('real-1', 'l1', 1, 'First', 'k1'), card('real-2', 'l1', 2, 'Second', 'k2')]),
      );
      await settle();
      expect(h.engine.ops()).toHaveLength(0);
    } finally {
      h.dispose();
    }
  });

  it('two tabs do not double-send: the Web Lock elects one drainer', async () => {
    await seed({
      id: 'op-x',
      kind: 'create-card',
      payload: {
        kind: 'create-card',
        tempId: 't1',
        listId: 'l1',
        title: 'Shared',
        position: 1,
        clientOp: 'k1',
      },
    });
    const locks = fakeLocks();
    let sends = 0;
    const sendsImpl = {
      createCard: async () => {
        sends += 1;
        return 'real-1';
      },
    };
    const tabA = makeHarness({ initial: snapshot([]), locks, sends: sendsImpl });
    const tabB = makeHarness({ initial: snapshot([]), locks, sends: sendsImpl });
    try {
      await settle();
      await settle();
      // Both tabs rehydrated the queued op (their own engine copies);
      // both kicked on boot. The lock serialized the passes, and the
      // winner's ACK deleted the record before the loser listed — one
      // send for the whole browser.
      expect(sends).toBe(1);
      expect(await listRecords()).toHaveLength(0);
    } finally {
      tabA.dispose();
      tabB.dispose();
    }
  });

  it('an online refusal is the toast’s alone: the op fails, nothing enters the queue (#267 rule 1)', async () => {
    const refusal = () => {
      // The wire shape of a server-function refusal: the handle rides in
      // name, the plain sentence in message (#251's sanitization).
      throw Object.assign(
        new Error('this list still has open cards — move or resolve them first'),
        { name: 'ORB_PRECONDITION' },
      );
    };
    const h = makeHarness({
      initial: snapshot([card('c1', 'l1', 1)]),
      sends: { updateCard: async () => refusal() },
    });
    try {
      await settle();
      const spec = h.outbox.spec(
        { kind: 'update-card', cardId: 'c1', title: 'Nope' },
        () => h.sends.updateCard('c1', { title: 'Nope' }, null),
        'op-r',
      );
      h.engine.mutate(spec, 'op-r');
      await settle();
      // ONE surface — the engine's: the op failed (the toast shows the
      // reason and offers its retry) and the screen reverted.
      expect(h.engine.failed()).toHaveLength(1);
      expect(h.engine.failed()[0]?.code).toBe('PRECONDITION');
      expect(h.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('c1');
      // …and NOTHING entered the queue: no red chip, no panel entry.
      expect(await listRecords()).toEqual([]);
      // ADR-0022: a rejection is not retried by the queue — a pass
      // never re-sends it.
      h.outbox.kick();
      await settle();
      expect(h.sends.counts.updateCard).toBe(1);
      // The user dismisses the toast: nothing is left to clean up.
      h.engine.dismiss('op-r');
      await settle();
      expect(await listRecords()).toHaveLength(0);
    } finally {
      h.dispose();
    }
  });

  // #267 rule 1 — EVERY non-retryable server refusal of an online
  // action follows the same rule, whatever the server's reason: one
  // toast on the author's screen, no queue entry. A test per kind.
  for (const [code, reason] of [
    ['NOT_FOUND', 'card not found or no access'],
    ['FORBIDDEN', 'you can no longer edit this board'],
    ['OUT_OF_SCOPE', 'that card is outside this board'],
    ['READ_ONLY', 'the board is read-only'],
    ['CONFLICT', 'someone else changed this card'],
    ['VALIDATION', 'the title is too long'],
    ['PRECONDITION', 'this list still has open cards — move or resolve them first'],
  ] as const) {
    it(`an online ${code} refusal never enters the queue (#267 rule 1)`, async () => {
      const h = makeHarness({
        initial: snapshot([card('c1', 'l1', 1)]),
        sends: {
          updateCard: async () => {
            throw Object.assign(new Error(reason), { name: `ORB_${code}` });
          },
        },
      });
      try {
        await settle();
        const spec = h.outbox.spec(
          { kind: 'update-card', cardId: 'c1', title: 'Nope' },
          () => h.sends.updateCard('c1', { title: 'Nope' }, null),
          `op-${code}`,
        );
        h.engine.mutate(spec, `op-${code}`);
        await settle();
        expect(h.engine.failed()).toHaveLength(1); // the toast, with its code
        expect(h.engine.failed()[0]?.code).toBe(code);
        expect(h.engine.failed()[0]?.error).toBe(reason);
        expect(await listRecords()).toEqual([]); // no queue entry
      } finally {
        h.dispose();
      }
    });
  }

  it('a queued change refused later is the queue panel’s alone: no toast, the record keeps the reason (#267 rule 3)', async () => {
    let online = false;
    const h = makeHarness({
      initial: snapshot([card('c1', 'l1', 1)]),
      sends: {
        updateCard: async () => {
          if (!online) throw new TypeError('Failed to fetch');
          throw Object.assign(
            new Error('this list still has open cards — move or resolve them first'),
            { name: 'ORB_PRECONDITION' },
          );
        },
      },
    });
    try {
      await settle();
      const spec = h.outbox.spec(
        { kind: 'update-card', cardId: 'c1', title: 'Queued edit' },
        () => h.sends.updateCard('c1', { title: 'Queued edit' }, null),
        'op-q',
      );
      h.engine.mutate(spec, 'op-q');
      await settle();
      // Rule 2 — waiting to send: the queue chip alone, no toast, and
      // the edit is still applied (pending).
      expect(h.engine.failed()).toHaveLength(0);
      expect((await listRecords()).map((r) => r.id)).toEqual(['op-q']);
      expect(h.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Queued edit');

      // Back online: the drain re-sends the queued change, the server
      // refuses it.
      online = true;
      h.outbox.kick();
      await settle();
      await settle();
      // Rule 3 — the queue panel owns it alone: the record carries the
      // plain reason…
      const [record] = await listRecords();
      expect(record?.state).toBe('failed');
      expect(record?.reason).toBe('this list still has open cards — move or resolve them first');
      // …the op retired QUIETLY — the revert ran, but no toast and no
      // tray line (the author may not be watching)…
      expect(h.engine.failed()).toHaveLength(0);
      expect(h.engine.ops().some((op) => op.id === 'op-q')).toBe(false);
      // …and the durable state is back on screen.
      expect(h.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('c1');
    } finally {
      h.dispose();
    }
  });

  it('the queue is scoped to the user, expires after 7 days, and purges on sign-out', async () => {
    const h = makeHarness({ initial: snapshot([card('c1', 'l1', 1)]) });
    try {
      await settle();
      const spec = h.outbox.spec(
        { kind: 'move-card', cardId: 'c1', listId: 'l2', position: 3 },
        () => h.sends.moveCard('c1', 'l2', 3),
        'op-s',
      );
      h.engine.mutate(spec, 'op-s');
      await settle();
      // Another user's board never sees it.
      const { outboxList, OUTBOX_TTL_MS, outboxPurgeUser } = await import('./outbox-store');
      expect(await outboxList('someone-else', 'b1')).toHaveLength(0);
      // Age a record past the TTL: the 7-day expiry prunes it on list.
      const backend = memoryBackend();
      await backend.add({
        userId: 'u1',
        boardId: 'b1',
        kind: 'move-card',
        payload: { kind: 'move-card', cardId: 'c1', listId: 'l2', position: 3 },
        enqueuedAt: Date.now() - (OUTBOX_TTL_MS + 1),
        attempts: 0,
        id: 'op-old',
      });
      __setOutboxBackend(backend);
      expect(await outboxList('u1', 'b1')).toHaveLength(0);
      // The sign-out purge: a fresh record goes when the user signs out.
      const backend2 = memoryBackend();
      await backend2.add({
        userId: 'u1',
        boardId: 'b1',
        kind: 'move-card',
        payload: { kind: 'move-card', cardId: 'c1', listId: 'l2', position: 4 },
        enqueuedAt: Date.now(),
        attempts: 0,
        id: 'op-t',
      });
      __setOutboxBackend(backend2);
      expect(await outboxList('u1', 'b1')).toHaveLength(1);
      outboxPurgeUser('u1');
      await settle();
      expect(await outboxList('u1', 'b1')).toHaveLength(0);
    } finally {
      h.dispose();
    }
  });
});
