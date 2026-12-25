// Sync engine tests: the outbox lifecycle. Every scenario here is a
// behavior the product demands — instant application, concurrent ops,
// no regressions on lagging echoes, failure reverts with retry.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot, createSignal, flush } from 'solid-js';

import { createBoardEngine, pendingOpCount, type OpSpec } from './sync';
import type { CardView } from './boards';
import { applyBoardOp, echoBoardOp, guardsFor, tempIdsFor, type BoardOpPayload } from './board-ops';
import type { BoardSnapshot, CardRow, ListRow } from './boards';
import { OrbitError } from './errors/catalogue';
import { RETRY_CAP_MS } from './retry-policy';
// ── fixtures ──────────────────────────────────────────────────────────────

const lists = (over: ListRow[] = []): ListRow[] => [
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
  {
    id: 'l3',
    board_id: 'b1',
    name: 'Done',
    position: 3,
    created_at: '',
    client_op: null,
    description: '',
    deleted_at: null,
    deleted_by: null,
    column_id: 'col',
    resolves_cards: false,
  },
  ...over,
];

const card = (id: string, listId: string, position: number, title = id): CardView => ({
  id,
  board_id: 'b1',
  list_id: listId,
  title,
  description: '',
  position,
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
});

const snapshot = (cards: CardView[], ls = lists()): BoardSnapshot => ({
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
  lists: ls,
  cards,
  revision: 1,
  myAccess: 'edit',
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

// ── harness ───────────────────────────────────────────────────────────────

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

type Deferred = { resolve: () => void; reject: (e: unknown) => void };

function makeHarness(initial: BoardSnapshot) {
  const queue: BoardSnapshot[] = [];
  let wake: (() => void) | undefined;
  const sent: Deferred[] = [];

  const push = (next: BoardSnapshot) => {
    queue.push(next);
    if (wake) {
      const w = wake;
      wake = undefined;
      w();
    }
  };

  async function* fakeStream(): AsyncGenerator<BoardSnapshot> {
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

  let engine!: ReturnType<typeof createBoardEngine>;
  const dispose = createRoot((d) => {
    engine = createBoardEngine(fakeStream, () => 'b1', EMPTY);
    return d;
  });

  return { engine, push, sent, dispose };
}

/** A server call that lands in `sent` until the test resolves it. */
const deferredSend = (sent: Deferred[]) => () => {
  const promise = new Promise<void>((resolve, reject) => {
    sent.push({ resolve, reject });
  });
  return promise;
};

// ── tests ─────────────────────────────────────────────────────────────────

describe('sync engine', () => {
  afterEach(() => {
    // Roots are disposed by each harness's test end (kept simple: one
    // harness per test, disposed at the end).
  });

  it('applies the initial snapshot', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    await settle();
    expect(h.engine.view().cards.length).toBe(1);
    h.dispose();
  });

  it('moves are INSTANT and concurrent ops never block each other', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1), card('c2', 'l1', 2)]));
    await settle();

    const move = (id: string, toList: string): OpSpec<BoardSnapshot> => ({
      kind: 'moveCard',
      guards: [id],
      apply: (draft) => {
        const target = draft.cards.find((c) => c.id === id);
        if (target) target.list_id = toList;
      },
      send: deferredSend(h.sent),
      echo: (d) => d.cards.find((c) => c.id === id)?.list_id === toList,
    });

    h.engine.mutate(move('c1', 'l2'));
    h.engine.mutate(move('c2', 'l3'));
    flush();
    // Both applied instantly — no serialization, no waiting.
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');
    expect(h.engine.view().cards.find((c) => c.id === 'c2')?.list_id).toBe('l3');
    expect(h.sent.length).toBe(2);

    // First server call resolves; the echo arrives. The second is still in
    // flight — nothing regresses.
    h.sent[0].resolve();
    h.push(snapshot([card('c1', 'l2', 1), card('c2', 'l1', 2)]));
    await settle();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');
    expect(h.engine.view().cards.find((c) => c.id === 'c2')?.list_id).toBe('l3');
    expect(h.engine.ops().length).toBe(1); // only the second op remains

    h.sent[0].resolve(); // second call's deferred (index shifted)
    h.push(snapshot([card('c1', 'l2', 1), card('c2', 'l3', 1)]));
    await settle();
    expect(h.engine.ops().length).toBe(0);
    expect(h.engine.view().cards.find((c) => c.id === 'c2')?.list_id).toBe('l3');
    h.dispose();
  });

  it('a lagging echo never regresses the view (the no-flash property)', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    await settle();

    h.engine.mutate({
      kind: 'moveCard',
      guards: ['card:c1'],
      apply: (draft) => {
        const target = draft.cards.find((c) => c.id === 'c1');
        if (target) target.list_id = 'l2';
      },
      send: deferredSend(h.sent),
      echo: (d) => d.cards.find((c) => c.id === 'c1')?.list_id === 'l2',
    });
    flush();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');

    // The server committed the move — but an OLDER snapshot (the pre-move
    // state, still in the realtime pipeline) arrives next. The guard keeps
    // the local truth on screen.
    h.sent[0].resolve();
    h.push(snapshot([card('c1', 'l1', 1)]));
    await settle();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');
    expect(h.engine.ops().length).toBe(1); // guard still held

    // The echo that matches retires the guard — no visible change.
    h.push(snapshot([card('c1', 'l2', 1)]));
    await settle();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');
    expect(h.engine.ops().length).toBe(0);
    h.dispose();
  });

  it('adds are instant; the temp entity swaps for the real one on echo', async () => {
    const h = makeHarness(snapshot([]));
    await settle();

    const tempId = 'temp-1';
    h.engine.mutate({
      kind: 'addCard',
      guards: [tempId],
      tempIds: [tempId],
      apply: (draft) => {
        draft.cards.push({ ...card(tempId, 'l1', 1, 'New card') });
      },
      send: async () => 'real-1',
      echo: (d) => d.cards.some((c) => c.title === 'New card' && c.list_id === 'l1'),
    });
    flush();
    expect(h.engine.view().cards.some((c) => c.id === tempId)).toBe(true);

    h.push(snapshot([card('real-1', 'l1', 1, 'New card')]));
    await settle();
    const ids = h.engine.view().cards.map((c) => c.id);
    expect(ids).toContain('real-1');
    expect(ids).not.toContain(tempId);
    expect(h.engine.ops().length).toBe(0);
    h.dispose();
  });

  it('failures revert to the durable state and surface a retryable error', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    await settle();

    h.engine.mutate({
      kind: 'moveCard',
      guards: ['card:c1'],
      apply: (draft) => {
        const target = draft.cards.find((c) => c.id === 'c1');
        if (target) target.list_id = 'l2';
      },
      send: deferredSend(h.sent),
      echo: (d) => d.cards.find((c) => c.id === 'c1')?.list_id === 'l2',
    });
    flush();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');

    // The server refuses: the card snaps back and the failure is visible.
    h.sent[0].reject(new Error('not allowed'));
    await settle();
    // Probe: does a fresh durable emission converge the view?
    h.push(snapshot([card('c1', 'l1', 1)]));
    await settle();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l1');
    expect(h.engine.failed().length).toBe(1);
    expect(h.engine.failed()[0].error).toBe('not allowed');

    // Retry succeeds: the change re-applies through the echo.
    const failed = h.engine.failed()[0];
    const original = deferredSend([]); // a fresh deferred for the retry
    // Replace the send by calling retry after re-registering? Retry uses the
    // ORIGINAL spec's send — the first deferred is spent. Assert retry
    // marks it inFlight, then push the echo to retire it.
    const retried = h.sent; // no new deferred: the retried send adds one
    h.engine.retry(failed.id);
    await settle();
    expect(h.engine.failed().length).toBe(0);
    expect(h.engine.ops()[0].status).toBe('inFlight');
    h.sent[0].resolve();
    h.push(snapshot([card('c1', 'l2', 1)]));
    await settle();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');
    expect(h.engine.ops().length).toBe(0);
    void retried;
    void original;
    h.dispose();
  });

  it('captures the message from a plain-object rejection (initial + retry)', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    await settle();

    // Server-function failures don't always arrive as Error instances —
    // the RPC layer can hand back a reconstructed plain object. The op's
    // error must carry its message, not "[object Object]" (card #13).
    h.engine.mutate({
      kind: 'moveCard',
      guards: ['card:c1'],
      apply: (draft) => {
        const target = draft.cards.find((c) => c.id === 'c1');
        if (target) target.list_id = 'l2';
      },
      send: deferredSend(h.sent),
      echo: (d) => d.cards.find((c) => c.id === 'c1')?.list_id === 'l2',
    });
    flush();
    h.sent[0].reject({ message: 'not allowed' });
    await settle();
    expect(h.engine.failed().length).toBe(1);
    expect(h.engine.failed()[0].error).toBe('not allowed');

    // The retry path captures through its own fail handler — same rule.
    h.engine.retry(h.engine.failed()[0].id);
    await settle();
    expect(h.engine.failed().length).toBe(0);
    expect(h.engine.ops()[0].status).toBe('inFlight');
    h.sent[1].reject({ message: 'still not allowed' });
    await settle();
    expect(h.engine.failed().length).toBe(1);
    expect(h.engine.failed()[0].error).toBe('still not allowed');
    h.dispose();
  });

  it('an expired session fails an idempotent op at once — no re-sending forever (#251)', async () => {
    // The wire shape of a refused session: the RPC answers every thrown
    // server error with a 500, so before #251 this classified as a 5xx
    // blip and the idempotent rename re-sent on the backoff schedule
    // forever — "Syncing…" that never lands and never reaches the tray.
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    await settle();

    h.engine.mutate({
      kind: 'updateCard',
      idempotent: true,
      guards: ['card:c1'],
      apply: (draft) => {
        const target = draft.cards.find((c) => c.id === 'c1');
        if (target) target.title = 'Renamed';
      },
      send: () =>
        Promise.reject({ name: 'AuthRequiredError', message: 'Sign in first', status: 500 }),
      echo: (d) => d.cards.find((c) => c.id === 'c1')?.title === 'Renamed',
    });
    flush();
    await settle();

    // Terminal at once: the op is failed (the tray tells the user to
    // sign in), not held on the backoff schedule…
    expect(h.engine.failed().length).toBe(1);
    expect(h.engine.failed()[0].error).toBe('Sign in first');
    // …the refusal stays the WRITE's failure — the board does not
    // bounce the user mid-edit over it; the tray tells, the record
    // waits, and the sign-in round trip is the auth-guard's…
    expect(h.engine.sessionExpired()).toBe(false);
    // …the card snapped back to the durable state…
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('c1');
    // …and nothing is in flight or waiting to re-send.
    expect(h.engine.ops().some((op) => op.status === 'inFlight')).toBe(false);
    h.dispose();
  });

  it('a failed op reverts WITHOUT a follow-up wire emission', async () => {
    // Regression: the store used to share row objects with the wire
    // snapshot, so the in-place local edit poisoned the durable state and
    // the re-merge "confirmed" the local change; the revert only ever
    // landed when a later wire emission delivered fresh objects. The
    // engine must restore the durable state on its own, immediately.
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    await settle();

    h.engine.mutate({
      kind: 'moveCard',
      guards: ['card:c1'],
      apply: (draft) => {
        const target = draft.cards.find((c) => c.id === 'c1');
        if (target) target.list_id = 'l2';
      },
      send: deferredSend(h.sent),
      echo: (d) => d.cards.find((c) => c.id === 'c1')?.list_id === 'l2',
    });
    flush();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');

    h.sent[0].reject(new Error('not allowed'));
    await settle();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l1');
    expect(h.engine.failed().length).toBe(1);
    // A plain refusal is the WRITE's failure, not the session's: the
    // route must not leave for sign-in over it.
    expect(h.engine.sessionExpired()).toBe(false);
    h.dispose();
  });

  it('deletes are instant and revert on failure', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    await settle();

    h.engine.mutate({
      kind: 'deleteCard',
      guards: ['card:c1'],
      apply: (draft) => {
        draft.cards = draft.cards.filter((c) => c.id !== 'c1');
      },
      send: deferredSend(h.sent),
      echo: (d) => !d.cards.some((c) => c.id === 'c1'),
    });
    flush();
    expect(h.engine.view().cards.length).toBe(0);

    h.sent[0].reject(new Error('nope'));
    await settle();
    expect(h.engine.view().cards.length).toBe(1); // restored
    expect(h.engine.failed().length).toBe(1);
    h.dispose();
  });

  // ── provisional (relayed) ops: another viewer's change, predicted ──────

  /** A registry-shaped remote op over the board snapshot. */
  const remoteSpec = (payload: BoardOpPayload) => ({
    kind: payload.kind,
    guards: guardsFor(payload),
    tempIds: tempIdsFor(payload),
    apply: (draft: BoardSnapshot) => applyBoardOp(draft, payload, 'now'),
    echo: (durable: BoardSnapshot) => echoBoardOp(durable, payload),
  });

  it('a relayed op predicts instantly, guards intermediates, retires on echo', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    await settle();

    // The author (elsewhere) creates a card; we receive the relay.
    const payload: BoardOpPayload = {
      kind: 'create-card',
      tempId: 'tmp-9',
      listId: 'l1',
      title: 'Relayed',
      position: 2,
      clientOp: 'op-77',
    };
    expect(h.engine.applyRemote(remoteSpec(payload), 'op-77')).toBe('op-77');
    flush();
    expect(h.engine.view().cards.some((c) => c.id === 'tmp-9')).toBe(true);
    expect(h.engine.saving()).toBe(false); // provisional, not our write

    // An INTERMEDIATE durable snapshot (some other change, before the
    // author's write landed) must not clobber the prediction.
    h.push(snapshot([card('c1', 'l1', 1), card('c2', 'l2', 1)]));
    await settle();
    expect(h.engine.view().cards.some((c) => c.id === 'tmp-9')).toBe(true);

    // The echo arrives: the durable row the author stamped retires the
    // prediction and swaps the temp id for the real one.
    h.push(snapshot([card('c1', 'l1', 1), card('real-9', 'l1', 2, 'Relayed')]));
    // (the durable fixture lacks client_op — stamp it via the payload check)
    h.push({
      ...snapshot([card('c1', 'l1', 1), card('real-9', 'l1', 2, 'Relayed')]),
      cards: [card('c1', 'l1', 1), { ...card('real-9', 'l1', 2, 'Relayed'), client_op: 'op-77' }],
    });
    await settle();
    expect(h.engine.view().cards.some((c) => c.id === 'real-9')).toBe(true);
    expect(h.engine.view().cards.some((c) => c.id === 'tmp-9')).toBe(false);
    expect(h.engine.ops().some((op) => op.tempIds.includes('tmp-9'))).toBe(false);
    h.dispose();
  });

  it("the author's fail relay drops the prediction immediately", async () => {
    const h = makeHarness(snapshot([]));
    await settle();

    const payload: BoardOpPayload = {
      kind: 'create-list',
      tempId: 'tmp-list',
      name: 'Ghost list',
      position: 1,
      clientOp: 'op-88',
    };
    h.engine.applyRemote(remoteSpec(payload), 'op-88');
    flush();
    expect(h.engine.view().lists.some((l) => l.id === 'tmp-list')).toBe(true);

    // Duplicate relay is a no-op.
    expect(h.engine.applyRemote(remoteSpec(payload), 'op-88')).toBe(null);

    h.engine.failRemote('op-88');
    await settle();
    expect(h.engine.view().lists.some((l) => l.id === 'tmp-list')).toBe(false);
    expect(h.engine.failed().length).toBe(0); // never the receiver's failure
    h.dispose();
  });

  it('a provisional move lands EXACTLY where the echo will put it (order invariant)', async () => {
    // Regression: the apply used to mutate position without re-sorting the
    // view array, so a moved card showed at its old array slot ("top of the
    // list") until the durable merge sorted it a beat later.
    const h = makeHarness(
      snapshot([card('c1', 'l1', 1), card('c2', 'l1', 2), card('c3', 'l1', 3)]),
    );
    await settle();

    const move: BoardOpPayload = { kind: 'move-card', cardId: 'c1', listId: 'l1', position: 50 };
    h.engine.applyRemote(remoteSpec(move), 'op-sort');
    flush();
    const order = () =>
      h.engine
        .view()
        .cards.filter((c) => c.list_id === 'l1')
        .map((c) => c.id);
    expect(order()).toEqual(['c2', 'c3', 'c1']); // c1 LAST — where the echo will keep it

    // And the durable echo retires without any visual change.
    h.push(snapshot([card('c2', 'l1', 2), card('c3', 'l1', 3), card('c1', 'l1', 50)]));
    await settle();
    expect(order()).toEqual(['c2', 'c3', 'c1']);
    expect(h.engine.ops().length).toBe(0);
    h.dispose();
  });

  it('a relayed move guards against an older echo, then retires on its own', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    await settle();

    // A→x chain: the author moved the card to l2; we predict it.
    const move: BoardOpPayload = { kind: 'move-card', cardId: 'c1', listId: 'l2', position: 5 };
    h.engine.applyRemote(remoteSpec(move), 'op-m1');
    flush();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');

    // An OLDER durable snapshot (the card still in l1 — the echo of an
    // earlier change) must not snap the prediction back.
    h.push(snapshot([card('c1', 'l1', 1)]));
    await settle();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');

    // The author's write lands: retire silently.
    h.push(snapshot([card('c1', 'l2', 5)]));
    await settle();
    expect(h.engine.view().cards.find((c) => c.id === 'c1')?.list_id).toBe('l2');
    expect(h.engine.ops().length).toBe(0);
    h.dispose();
  });
});

// ── ingest: the L2 entity-store projection (phase 1) ──────────────────────

/** A board stream the test drives by hand: yields `first`, then whatever
 * `push` queues (the durable emissions the engine will ingest). */
function makeIngestHarness(first: BoardSnapshot) {
  const queue: BoardSnapshot[] = [];
  let wake: (() => void) | undefined;
  const sent: Deferred[] = [];
  async function* fakeStream(): AsyncGenerator<BoardSnapshot> {
    let current = first;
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
  /** The chip names the ingest hook observed, in arrival order. */
  const names: Array<string | undefined> = [];
  let engine!: ReturnType<typeof createBoardEngine>;
  const dispose = createRoot((d) => {
    engine = createBoardEngine(
      fakeStream,
      () => 'b1',
      EMPTY,
      undefined,
      undefined,
      // The entity-store projection under test: a miniature of
      // ingestBoardSnapshot — the cards' chips carry the tag rows.
      (snap) => names.push(snap.cards[0]?.tags[0]?.name),
    );
    return d;
  });
  const push = (next: BoardSnapshot) => {
    queue.push(next);
    wake?.();
  };
  return { engine, push, names, sent, dispose };
}

/** The `card` fixture, but with chips (the tag rows phase 1 ingests). */
const cardWithTags = (id: string, tags: Array<{ id: string; name: string }>): CardView => ({
  ...card(id, 'l1', 1),
  tags,
});

describe('sync engine ingest', () => {
  it('normalizes every durable emission — never a local apply', async () => {
    const h = makeIngestHarness(snapshot([cardWithTags('c1', [{ id: 't1', name: 'alpha' }])]));
    await settle();
    // The first durable emission ingested (the snapshot's chip name).
    expect(h.names).toEqual(['alpha']);

    // A LOCAL apply (an outbox op in flight) never ingests — only durable
    // emissions do; the op's change reaches the store with its echo.
    h.engine.mutate({
      kind: 'rename-tag',
      guards: ['t1'],
      apply: (draft) => {
        draft.cards[0].tags = [{ id: 't1', name: 'local-only' }];
      },
      send: deferredSend(h.sent),
      echo: (d) => d.cards[0]?.tags[0]?.name === 'new',
    });
    flush();
    expect(h.engine.view().cards[0]?.tags[0]?.name).toBe('local-only'); // applied to the view…
    expect(h.names).toEqual(['alpha']); // …but NOT ingested into the store.

    // The durable echo lands — ingested with it, in that same pass.
    h.sent[0].resolve();
    h.push(snapshot([cardWithTags('c1', [{ id: 't1', name: 'new' }])]));
    await settle();
    expect(h.names).toEqual(['alpha', 'new']);
    h.dispose();
  });

  it('a rename that rides a later snapshot moves the store in that pass', async () => {
    const h = makeIngestHarness(snapshot([cardWithTags('c1', [{ id: 't1', name: 'old' }])]));
    await settle();
    expect(h.names).toEqual(['old']);

    // The rename arrives the Phase 1 way: inside the next snapshot.
    h.push(snapshot([cardWithTags('c1', [{ id: 't1', name: 'new' }])]));
    await settle();
    expect(h.names).toEqual(['old', 'new']);
    h.dispose();
  });
});

// ── resolved (#234: surfaces gate their empty states on it) ────────────────

describe('resolved', () => {
  it('flips on the first real emission — never on the loading seed', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    try {
      expect(h.engine.resolved()).toBe(false);
      await settle();
      expect(h.engine.resolved()).toBe(true);
      expect(h.engine.view().cards.map((row) => row.id)).toEqual(['c1']);
    } finally {
      h.dispose();
    }
  });

  it('resolves on a genuinely empty first emission — a zero-board workspace', async () => {
    // The brand-new-user path (#235 territory): the stream's first REAL
    // answer is empty — a fresh object, content-equal to the engine's
    // seed but never the seed reference, exactly what the server sends
    // for a workspace with no boards. If resolved() failed to flip here,
    // the dashboard would skeleton forever and the empty state could
    // never paint.
    const fresh = { ...EMPTY, board: { ...EMPTY.board } };
    const h = makeHarness(fresh);
    try {
      await settle();
      expect(h.engine.resolved()).toBe(true);
      expect(h.engine.view().cards).toHaveLength(0);
      expect(h.engine.view().lists).toHaveLength(0);
    } finally {
      h.dispose();
    }
  });

  it('stays false while the stream has not answered — a skeleton, not "no boards"', async () => {
    let unstall: (() => void) | undefined;
    async function* stalled(): AsyncGenerator<BoardSnapshot> {
      await new Promise<void>((resolve) => {
        unstall = resolve;
      });
      yield snapshot([card('c1', 'l1', 1)]);
    }
    let engine!: ReturnType<typeof createBoardEngine>;
    const dispose = createRoot((d) => {
      engine = createBoardEngine(stalled, () => 'b1', EMPTY);
      return d;
    });
    try {
      await settle();
      await settle();
      // The source's LOADING seed is serving — identical in content to a
      // genuinely empty workspace, so only it must not resolve the view.
      expect(engine.resolved()).toBe(false);
      expect(engine.view().cards).toHaveLength(0);
      unstall!();
      await settle();
      await settle();
      expect(engine.resolved()).toBe(true);
      expect(engine.view().cards).toHaveLength(1);
    } finally {
      dispose();
    }
  });
});

// ── follow-ups behind pending creates (#230) ───────────────────────────────
// A create holds a provisional id until its write is durable; an edit or
// delete on that row must queue behind it and send the id the create
// minted — never the provisional one, which the database has never seen.

describe('follow-ups behind pending creates (#230)', () => {
  it('queues an edit behind a pending create and sends the id the ACK minted', async () => {
    const h = makeHarness(snapshot([]));
    try {
      let ack: ((value: unknown) => void) | undefined;
      const editSends: Array<{ resolved: Record<string, string>; resolve: () => void }> = [];
      h.engine.mutate({
        kind: 'addCard',
        guards: ['temp-1'],
        tempIds: ['temp-1'],
        apply: (draft) => {
          draft.cards.push({ ...card('temp-1', 'l1', 1, 'New card') });
        },
        send: () =>
          new Promise((resolve) => {
            ack = resolve;
          }),
        resolveAck: (value): Record<string, string> => {
          const resolved: Record<string, string> = {};
          if (typeof value === 'string') resolved['temp-1'] = value;
          return resolved;
        },
        resolveIds: (d): Record<string, string> => {
          const minted = d.cards.find((row) => row.title === 'New card');
          const resolved: Record<string, string> = {};
          if (minted) resolved['temp-1'] = minted.id;
          return resolved;
        },
        echo: (d) => d.cards.some((row) => row.title === 'New card'),
      });
      flush();
      // The follow-up lands while the create is still in flight — offline
      // ordering: its server call must strictly follow the create's.
      h.engine.mutate({
        kind: 'editCard',
        guards: ['temp-1'],
        awaits: ['temp-1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'temp-1');
          if (target) target.title = 'Edited';
        },
        send: (resolved) =>
          new Promise<void>((resolve) => {
            editSends.push({ resolved, resolve });
          }),
        echo: (d) => d.cards.some((row) => row.title === 'Edited' && row.id === 'real-1'),
      });
      flush();
      expect(h.engine.view().cards.find((row) => row.id === 'temp-1')?.title).toBe('Edited');
      // Parked, not sent: the create's call is the only one in flight.
      expect(editSends).toHaveLength(0);
      // The create must NOT be superseded by its follow-up — the shared
      // guard is a queueing link, not a competing write.
      expect(h.engine.ops().map((op) => op.kind)).toEqual(['addCard', 'editCard']);

      // The ACK returns the minted id: the follow-up dispatches with it.
      ack!('real-1');
      await settle();
      expect(editSends).toHaveLength(1);
      expect(editSends[0]!.resolved).toEqual({ 'temp-1': 'real-1' });

      // The echo retires the create; the follow-up holds until its own.
      h.push(snapshot([card('real-1', 'l1', 1, 'New card')]));
      await settle();
      expect(h.engine.ops().map((op) => op.kind)).toEqual(['editCard']);
      editSends[0]!.resolve();
      h.push(snapshot([card('real-1', 'l1', 1, 'Edited')]));
      await settle();
      expect(h.engine.ops()).toHaveLength(0);
      expect(h.engine.view().cards[0]?.title).toBe('Edited');
    } finally {
      h.dispose();
    }
  });

  it('dispatches a parked follow-up when the echo resolves the id (no ACK value)', async () => {
    const h = makeHarness(snapshot([]));
    try {
      let ack: (() => void) | undefined;
      const editSends: Array<Record<string, string>> = [];
      h.engine.mutate({
        kind: 'addCard',
        guards: ['temp-1'],
        tempIds: ['temp-1'],
        apply: (draft) => {
          draft.cards.push({ ...card('temp-1', 'l1', 1, 'New card') });
        },
        send: () =>
          new Promise<void>((resolve) => {
            ack = resolve;
          }),
        resolveIds: (d): Record<string, string> => {
          const minted = d.cards.find((row) => row.title === 'New card');
          const resolved: Record<string, string> = {};
          if (minted) resolved['temp-1'] = minted.id;
          return resolved;
        },
        echo: (d) => d.cards.some((row) => row.title === 'New card'),
      });
      flush();
      h.engine.mutate({
        kind: 'editCard',
        guards: ['temp-1'],
        awaits: ['temp-1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'temp-1');
          if (target) target.title = 'Edited';
        },
        send: (resolved) => {
          editSends.push(resolved);
          return new Promise<void>(() => {});
        },
        echo: (d) => d.cards.some((row) => row.title === 'Edited' && row.id === 'real-9'),
      });
      flush();
      expect(editSends).toHaveLength(0);
      // The write is durable, but the id rode the snapshot, not the ACK.
      ack!();
      await settle();
      expect(editSends).toHaveLength(0); // still parked — nothing resolved
      h.push(snapshot([card('real-9', 'l1', 1, 'New card')]));
      await settle();
      expect(editSends).toEqual([{ 'temp-1': 'real-9' }]);
    } finally {
      h.dispose();
    }
  });

  it('fails the parked follow-ups when the create fails', async () => {
    const h = makeHarness(snapshot([]));
    try {
      let rejectCreate: ((error: unknown) => void) | undefined;
      h.engine.mutate({
        kind: 'addCard',
        guards: ['temp-1'],
        tempIds: ['temp-1'],
        apply: (draft) => {
          draft.cards.push({ ...card('temp-1', 'l1', 1, 'New card') });
        },
        send: () =>
          new Promise((_resolve, reject) => {
            rejectCreate = reject;
          }),
        echo: (d) => d.cards.some((row) => row.title === 'New card'),
      });
      flush();
      h.engine.mutate({
        kind: 'editCard',
        guards: ['temp-1'],
        awaits: ['temp-1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'temp-1');
          if (target) target.title = 'Edited';
        },
        send: () => new Promise<void>(() => {}),
        echo: (d) => d.cards.some((row) => row.title === 'Edited'),
      });
      flush();
      expect(h.engine.saving()).toBe(true);
      // The create fails: its follow-up can never resolve a sendable id —
      // it fails with the create's cause instead of parking forever.
      rejectCreate!(new Error('not allowed'));
      await settle();
      const failed = h.engine.failed();
      expect(failed.map((op) => op.kind).sort()).toEqual(['addCard', 'editCard']);
      expect(failed.find((op) => op.kind === 'editCard')?.error).toBe('not allowed');
      // Both revert: the durable state wins again.
      expect(h.engine.view().cards).toHaveLength(0);
    } finally {
      h.dispose();
    }
  });

  it('awaits on a durable id never parks — plain edits send immediately', async () => {
    const h = makeHarness(snapshot([card('c1', 'l1', 1, 'Old card')]));
    try {
      const editSends: Array<Record<string, string>> = [];
      h.engine.mutate({
        kind: 'editCard',
        guards: ['card:c1'],
        awaits: ['c1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'c1');
          if (target) target.title = 'Renamed';
        },
        send: (resolved) => {
          editSends.push(resolved);
          return Promise.resolve();
        },
        echo: (d) => d.cards.some((row) => row.title === 'Renamed'),
      });
      flush();
      // Not provisional, never resolved: dispatched at once, args empty.
      expect(editSends).toEqual([{}]);
    } finally {
      h.dispose();
    }
  });
});

// ── parked follow-ups: sweep, retry, dismiss (#230) ────────────────────────
// A parked follow-up has no server call of its own — every path that
// ends its create (staleness, relay TTL, dismissal) must release it
// with the cause instead of leaving it queued behind a dead op, and a
// retry must never send the provisional id.

describe('parked follow-ups: sweep, retry, dismiss (#230)', () => {
  /** settle() under fake timers: advance 0ms (fires due 0ms timers and
   *  drains the microtask queue between them), then flush effects. */
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(0);
    flush();
  };

  it('a create that goes stale releases its parked follow-ups (the sweep)', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([]));
      await tick();
      const acks: Array<(value?: unknown) => void> = [];
      h.engine.mutate({
        kind: 'addCard',
        guards: ['temp-1'],
        tempIds: ['temp-1'],
        apply: (draft) => {
          draft.cards.push({ ...card('temp-1', 'l1', 1, 'New card') });
        },
        send: () =>
          new Promise((resolve) => {
            acks.push(resolve);
          }),
        resolveIds: (d): Record<string, string> => {
          const minted = d.cards.find((row) => row.title === 'New card');
          const resolved: Record<string, string> = {};
          if (minted) resolved['temp-1'] = minted.id;
          return resolved;
        },
        echo: (d) => d.cards.some((row) => row.title === 'New card'),
      });
      flush();
      const editSends: Array<Record<string, string>> = [];
      h.engine.mutate({
        kind: 'editCard',
        guards: ['temp-1'],
        awaits: ['temp-1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'temp-1');
          if (target) target.title = 'Edited';
        },
        send: (resolved) => {
          editSends.push(resolved);
          return new Promise<void>(() => {});
        },
        echo: (d) => d.cards.some((row) => row.title === 'Edited' && row.id === 'real-1'),
      });
      flush();
      expect(editSends).toHaveLength(0); // parked behind the create

      // The create ACKs — but no id rides the ACK, and the echo never
      // lands: the follow-up stays parked with nothing to resolve.
      acks[0]!(undefined);
      await tick();
      expect(editSends).toHaveLength(0);

      // 45s: far past the 40s staleness bound. The sweep fails the
      // create and releases the parked follow-up WITH THE CAUSE — a
      // parked op never sent, so nothing of its own ever times out.
      await vi.advanceTimersByTimeAsync(45_000);
      flush();
      const failed = h.engine.failed();
      expect(failed.map((op) => op.kind).sort()).toEqual(['addCard', 'editCard']);
      expect(failed.find((op) => op.kind === 'editCard')?.error).toBe('Timed out');
      expect(h.engine.saving()).toBe(false);
      // The view reverted: the durable state wins again.
      expect(h.engine.view().cards).toHaveLength(0);

      // The echo minting the id THIS late dispatches nothing — no
      // parked entry survives the release.
      h.push(snapshot([card('real-1', 'l1', 1, 'New card')]));
      await tick();
      expect(editSends).toHaveLength(0);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('a relayed create that expires releases its parked follow-ups (the sweep)', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([]));
      await tick();
      // Another viewer's create, predicted here: no send — the author
      // owns the write, the TTL sweep is the safety net.
      h.engine.applyRemote(
        {
          kind: 'create-card',
          guards: ['tmp-9'],
          tempIds: ['tmp-9'],
          apply: (draft) => {
            draft.cards.push({ ...card('tmp-9', 'l1', 2, 'Relayed') });
          },
          echo: (d) => d.cards.some((row) => row.id === 'real-9' && row.title === 'Relayed'),
        },
        'relay-1',
      );
      flush();
      const editSends: Array<Record<string, string>> = [];
      h.engine.mutate({
        kind: 'editCard',
        guards: ['tmp-9'],
        awaits: ['tmp-9'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'tmp-9');
          if (target) target.title = 'Edited';
        },
        send: (resolved) => {
          editSends.push(resolved);
          return new Promise<void>(() => {});
        },
        echo: (d) => d.cards.some((row) => row.title === 'Edited' && row.id === 'real-9'),
      });
      flush();
      expect(editSends).toHaveLength(0); // parked behind the prediction
      expect(h.engine.view().cards.find((row) => row.id === 'tmp-9')?.title).toBe('Edited');

      // Past the remote TTL the author never landed the write: the
      // prediction drops and the parked follow-up fails with it. (The
      // sweep ticks every 5s — the first tick past the 15s TTL is 20s;
      // at the 15s tick the age is exactly the TTL, not over it.)
      await vi.advanceTimersByTimeAsync(20_000);
      flush();
      const failed = h.engine.failed();
      expect(failed.map((op) => op.kind)).toEqual(['editCard']); // remotes never surface
      expect(failed[0]?.error).toBe('Timed out');
      expect(h.engine.view().cards).toHaveLength(0); // the prediction reverted
      expect(h.engine.saving()).toBe(false);

      // The durable row landing late dispatches nothing.
      h.push(snapshot([card('real-9', 'l1', 2, 'Relayed')]));
      await tick();
      expect(editSends).toHaveLength(0);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('retrying a failed follow-up re-parks while its create is pending, then sends the minted id', async () => {
    const h = makeHarness(snapshot([]));
    try {
      const createSends: Array<{
        resolve: (value: unknown) => void;
        reject: (e: unknown) => void;
      }> = [];
      const editSends: Array<Record<string, string>> = [];
      const createId = h.engine.mutate({
        kind: 'addCard',
        guards: ['temp-1'],
        tempIds: ['temp-1'],
        apply: (draft) => {
          draft.cards.push({ ...card('temp-1', 'l1', 1, 'New card') });
        },
        send: () =>
          new Promise<unknown>((resolve, reject) => {
            createSends.push({ resolve, reject });
          }),
        resolveAck: (value): Record<string, string> => {
          const resolved: Record<string, string> = {};
          if (typeof value === 'string') resolved['temp-1'] = value;
          return resolved;
        },
        resolveIds: (d): Record<string, string> => {
          const minted = d.cards.find((row) => row.title === 'New card');
          const resolved: Record<string, string> = {};
          if (minted) resolved['temp-1'] = minted.id;
          return resolved;
        },
        echo: (d) => d.cards.some((row) => row.title === 'New card'),
      });
      flush();
      const editId = h.engine.mutate({
        kind: 'editCard',
        guards: ['temp-1'],
        awaits: ['temp-1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'temp-1');
          if (target) target.title = 'Edited';
        },
        send: (resolved) => {
          editSends.push(resolved);
          return new Promise<void>(() => {});
        },
        echo: (d) => d.cards.some((row) => row.title === 'Edited' && row.id === 'real-1'),
      });
      flush();
      expect(editSends).toHaveLength(0); // parked

      // The create fails: the parked follow-up fails with it.
      createSends[0]!.reject(new Error('not allowed'));
      await settle();
      expect(
        h.engine
          .failed()
          .map((op) => op.kind)
          .sort(),
      ).toEqual(['addCard', 'editCard']);

      // Retry the CREATE (a fresh server call), then the FOLLOW-UP:
      // its create is pending again, so it re-parks — never sends the
      // provisional id — and its optimistic edit is re-applied.
      h.engine.retry(createId);
      flush();
      expect(createSends).toHaveLength(2);
      h.engine.retry(editId);
      flush();
      expect(editSends).toHaveLength(0); // re-parked
      expect(h.engine.view().cards.find((row) => row.id === 'temp-1')?.title).toBe('Edited');

      // The retried create ACKs with the minted id: the parked
      // follow-up dispatches with it.
      createSends[1]!.resolve('real-1');
      await settle();
      expect(editSends).toEqual([{ 'temp-1': 'real-1' }]);
    } finally {
      h.dispose();
    }
  });

  it('retrying a follow-up whose create already minted sends the resolved id at once', async () => {
    const h = makeHarness(snapshot([]));
    try {
      const editSends: Array<Record<string, string>> = [];
      h.engine.mutate({
        kind: 'addCard',
        guards: ['temp-1'],
        tempIds: ['temp-1'],
        apply: (draft) => {
          draft.cards.push({ ...card('temp-1', 'l1', 1, 'New card') });
        },
        send: async () => 'real-1',
        resolveAck: (value): Record<string, string> => {
          const resolved: Record<string, string> = {};
          if (typeof value === 'string') resolved['temp-1'] = value;
          return resolved;
        },
        resolveIds: (d): Record<string, string> => {
          const minted = d.cards.find((row) => row.title === 'New card');
          const resolved: Record<string, string> = {};
          if (minted) resolved['temp-1'] = minted.id;
          return resolved;
        },
        echo: (d) => d.cards.some((row) => row.title === 'New card'),
      });
      flush();
      // The create's send resolves: the minted id is in resolvedIds.
      await settle();

      let firstSend = true;
      const editId = h.engine.mutate({
        kind: 'editCard',
        guards: ['temp-1'],
        awaits: ['temp-1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'temp-1');
          if (target) target.title = 'Edited';
        },
        send: (resolved) => {
          editSends.push(resolved);
          // The first attempt fails server-side; the retry hangs open.
          if (firstSend) {
            firstSend = false;
            return Promise.reject(new Error('flaky'));
          }
          return new Promise<void>(() => {});
        },
        echo: (d) => d.cards.some((row) => row.title === 'Edited' && row.id === 'real-1'),
      });
      flush();
      // The id already minted: dispatched AT ONCE (no parking), with
      // the durable id — then the server call fails.
      await settle();
      expect(editSends).toEqual([{ 'temp-1': 'real-1' }]);
      expect(h.engine.failed().map((op) => op.kind)).toEqual(['editCard']);
      expect(h.engine.failed()[0]?.error).toBe('flaky');

      // The retry dispatches at once again — same resolved id, no
      // parking, no provisional id.
      h.engine.retry(editId);
      flush();
      expect(editSends).toEqual([{ 'temp-1': 'real-1' }, { 'temp-1': 'real-1' }]);
    } finally {
      h.dispose();
    }
  });

  it('a superseded parked follow-up leaves no queue residue — only the newest intent sends', async () => {
    const h = makeHarness(snapshot([]));
    try {
      const acks: Array<(value?: unknown) => void> = [];
      h.engine.mutate({
        kind: 'addCard',
        guards: ['temp-1'],
        tempIds: ['temp-1'],
        apply: (draft) => {
          draft.cards.push({ ...card('temp-1', 'l1', 1, 'New card') });
        },
        send: () =>
          new Promise((resolve) => {
            acks.push(resolve);
          }),
        resolveAck: (value): Record<string, string> => {
          const resolved: Record<string, string> = {};
          if (typeof value === 'string') resolved['temp-1'] = value;
          return resolved;
        },
        resolveIds: (d): Record<string, string> => {
          const minted = d.cards.find((row) => row.title === 'New card');
          const resolved: Record<string, string> = {};
          if (minted) resolved['temp-1'] = minted.id;
          return resolved;
        },
        echo: (d) => d.cards.some((row) => row.title === 'New card'),
      });
      flush();
      // The first edit parks…
      const editSends: Array<Record<string, string>> = [];
      h.engine.mutate({
        kind: 'editCard',
        guards: ['temp-1'],
        awaits: ['temp-1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'temp-1');
          if (target) target.title = 'Edited A';
        },
        send: (resolved) => {
          editSends.push(resolved);
          return new Promise<void>(() => {});
        },
        echo: (d) => d.cards.some((row) => row.title === 'Edited A' && row.id === 'real-1'),
      });
      flush();
      // …the second edit SUPERSEDES it (same guard, newest intent owns
      // the write) and parks in its place.
      h.engine.mutate({
        kind: 'editCard',
        guards: ['temp-1'],
        awaits: ['temp-1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'temp-1');
          if (target) target.title = 'Edited B';
        },
        send: (resolved) => {
          editSends.push(resolved);
          return new Promise<void>(() => {});
        },
        echo: (d) => d.cards.some((row) => row.title === 'Edited B' && row.id === 'real-1'),
      });
      flush();
      expect(editSends).toHaveLength(0); // both parked, nothing sent
      expect(h.engine.ops().map((op) => op.kind)).toEqual(['addCard', 'editCard']);

      // The create mints: the superseded entry drops out of the queue
      // quietly — exactly ONE send fires, the newest intent's.
      acks[0]!('real-1');
      await settle();
      expect(editSends).toEqual([{ 'temp-1': 'real-1' }]);

      // And nothing else is left parked: a second id resolution (the
      // echo, via resolveIds) dispatches no further send.
      h.push(snapshot([card('real-1', 'l1', 1, 'New card')]));
      await settle();
      expect(editSends).toHaveLength(1);
    } finally {
      h.dispose();
    }
  });

  it('dismissing a live create releases its parked follow-up — nothing left queued', async () => {
    const h = makeHarness(snapshot([]));
    try {
      const editSends: Array<Record<string, string>> = [];
      const createId = h.engine.mutate({
        kind: 'addCard',
        guards: ['temp-1'],
        tempIds: ['temp-1'],
        apply: (draft) => {
          draft.cards.push({ ...card('temp-1', 'l1', 1, 'New card') });
        },
        send: () => new Promise<void>(() => {}), // never settles
        resolveIds: (d): Record<string, string> => {
          const minted = d.cards.find((row) => row.title === 'New card');
          const resolved: Record<string, string> = {};
          if (minted) resolved['temp-1'] = minted.id;
          return resolved;
        },
        echo: (d) => d.cards.some((row) => row.title === 'New card'),
      });
      flush();
      const editId = h.engine.mutate({
        kind: 'editCard',
        guards: ['temp-1'],
        awaits: ['temp-1'],
        apply: (draft) => {
          const target = draft.cards.find((row) => row.id === 'temp-1');
          if (target) target.title = 'Edited';
        },
        send: (resolved) => {
          editSends.push(resolved);
          return new Promise<void>(() => {});
        },
        echo: (d) => d.cards.some((row) => row.title === 'Edited' && row.id === 'real-1'),
      });
      flush();
      expect(editSends).toHaveLength(0); // parked

      // The defensive path: a live create dismissed out from under a
      // parked follow-up — it must fail with the cause, not queue
      // behind an op that no longer exists.
      h.engine.dismiss(createId);
      await settle();
      expect(h.engine.ops().some((op) => op.id === createId)).toBe(false);
      const failed = h.engine.failed();
      expect(failed.map((op) => op.kind)).toEqual(['editCard']);
      expect(failed[0]?.error).toBe('Timed out');
      // The create's guard dropped with it: the view reverted.
      expect(h.engine.view().cards).toHaveLength(0);

      // The durable row landing late dispatches nothing — the parked
      // entry is gone.
      h.push(snapshot([card('real-1', 'l1', 1, 'New card')]));
      await settle();
      expect(editSends).toHaveLength(0);
      h.engine.dismiss(editId); // clean up the failed follow-up
    } finally {
      h.dispose();
    }
  });
});

// ── #241: the engine owns its stream lifetime ─────────────────────────────
// An abandoned pull loop parks on a quiet live channel forever (a
// generator suspended at that await can never process its return()), so
// a source only ever closes when its engine tells it to. The engine owns
// exactly the two abandonment paths: disposal (the route leaves) and the
// key recompute (the same route switches boards). These pin the
// discipline against a source shaped like the router's raw subscriber —
// one parked pull at a time, a `cancel()` that settles it and returns
// the iterator — which is what lib/cache.ts's `cancellable` provides in
// production. Kept hand-rolled here so the contract fails on the pre-fix
// engine for the behavior, not for a missing import.

describe('#241: the engine owns its stream lifetime', () => {
  /** A router-shaped cancelable source: yields its snapshots, then parks
   *  on the quiet channel; `cancel()` settles the parked pull and
   *  returns the subscriber iterator (releasing the channel's wire). */
  function liveSource(snapshots: BoardSnapshot[]) {
    const log: string[] = [];
    let served = 0;
    let cancelled = false;
    let returned = false;
    const parked: Array<(result: IteratorResult<BoardSnapshot>) => void> = [];
    const iterator: AsyncIterator<BoardSnapshot> = {
      next: () => {
        if (cancelled) return Promise.resolve({ done: true as const, value: undefined });
        if (served < snapshots.length)
          return Promise.resolve({ done: false as const, value: snapshots[served++] });
        return new Promise((resolve) => parked.push(resolve));
      },
      return: () => {
        returned = true;
        log.push('return');
        return Promise.resolve({ done: true as const, value: undefined });
      },
    };
    return {
      log,
      returned: () => returned,
      source: {
        [Symbol.asyncIterator]: () => iterator,
        cancel: () => {
          if (cancelled) return;
          cancelled = true;
          log.push('cancel');
          for (const waiter of parked.splice(0)) waiter({ done: true, value: undefined });
          void iterator.return?.();
        },
      } as AsyncIterable<BoardSnapshot> & { cancel(): void },
    };
  }

  it('disposing the engine returns its source iterator', async () => {
    const live = liveSource([snapshot([card('c1', 'l1', 1)])]);
    let engine!: ReturnType<typeof createBoardEngine>;
    const dispose = createRoot((d) => {
      engine = createBoardEngine(
        () => live.source,
        () => 'b1',
        EMPTY,
      );
      return d;
    });
    try {
      await settle();
      expect(engine.view().cards.map((c) => c.id)).toEqual(['c1']); // adopted + applied
      dispose(); // the route leaves
      await settle();
      expect(live.log).toEqual(['cancel', 'return']); // the source was closed
    } finally {
      dispose();
    }
  });

  it('recomputing the key returns the displaced source iterator, never the new one', async () => {
    const [key, setKey] = createSignal('b1');
    const sources = new Map<string, ReturnType<typeof liveSource>>();
    const streamSource = (boardId: string) => {
      const live = liveSource([snapshot([card(`${boardId}-card`, 'l1', 1)])]);
      sources.set(boardId, live);
      return live.source;
    };
    let engine!: ReturnType<typeof createBoardEngine>;
    const dispose = createRoot((d) => {
      engine = createBoardEngine(streamSource, () => key(), EMPTY);
      return d;
    });
    try {
      await settle();
      expect(engine.view().cards.map((c) => c.id)).toEqual(['b1-card']);

      setKey('b2'); // a board switch on the same route
      await settle();
      // The displaced source was closed; the new one is live and applied.
      expect(sources.get('b1')?.log).toEqual(['cancel', 'return']);
      expect(sources.get('b2')?.log).toEqual([]);
      expect(engine.view().cards.map((c) => c.id)).toEqual(['b2-card']);
    } finally {
      dispose();
    }
  });

  it('a source resolving after disposal is returned at the adopt point', async () => {
    const live = liveSource([snapshot([card('c1', 'l1', 1)])]);
    let land: (() => void) | undefined;
    // The route leaves while the live query is still connecting; the
    // source lands only afterwards. (streamSource's type is sync — the
    // engine awaits it either way; the cast keeps the fixture honest.)
    const streamSource = () =>
      new Promise<AsyncIterable<BoardSnapshot>>((resolve) => {
        land = () => resolve(live.source);
      }) as unknown as AsyncIterable<BoardSnapshot>;
    const dispose = createRoot((d) => {
      createBoardEngine(streamSource, () => 'b1', EMPTY);
      return d;
    });
    try {
      await settle();
      dispose(); // gone before the connection lands
      land?.();
      await settle();
      // No pull will ever follow the adopt — the engine closes it there.
      expect(live.log).toEqual(['cancel', 'return']);
    } finally {
      dispose();
    }
  });
});

// ── #144: the persisted-outbox engine hooks ───────────────────────────────
// parkOnTransport, replay and resume are the engine's side of the
// durable queue (ADR-0023): a transport failure parks instead of
// failing, and a replayed op enters without dispatching so the outbox
// drain owns when it sends.

describe('#144: persisted-outbox engine hooks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a transport failure parks: the edit stays applied, pending, and resume re-sends it', async () => {
    const { engine, push, dispose } = makeHarness(snapshot([card('c1', 'l1', 1)]));
    try {
      await settle();
      let failures = 0;
      let online = false; // the connectivity verdict flips mid-test
      const send = vi.fn(async () => {
        if (!online) throw new TypeError('Failed to fetch');
      });
      const opId = engine.mutate({
        kind: 'update-card',
        guards: guardsFor({ kind: 'update-card', cardId: 'c1', title: 'Renamed' }),
        apply: (draft) =>
          applyBoardOp(draft, { kind: 'update-card', cardId: 'c1', title: 'Renamed' }, ''),
        send,
        echo: (durable) =>
          echoBoardOp(durable, { kind: 'update-card', cardId: 'c1', title: 'Renamed' }),
        parkOnTransport: (error) => error instanceof TypeError,
      });
      await settle();
      // Parked, not failed: the local edit is still in the view and the
      // op is still in flight (the pending badge keeps showing).
      expect(engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Renamed');
      expect(engine.failed()).toHaveLength(0);
      expect(engine.ops().some((op) => op.id === opId && op.status === 'inFlight')).toBe(true);
      expect(send).toHaveBeenCalledTimes(1);
      // A durable snapshot lands while parked: the guard HOLDS the edit
      // (local-wins-until-echo, the parked op is still in flight).
      push(snapshot([card('c1', 'l1', 1)]));
      await settle();
      expect(engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Renamed');
      failures = engine.failed().length;
      expect(failures).toBe(0);
      // Connectivity returns: the drain resumes, the send sticks, the
      // echo retires the op — one write, applied once.
      online = true;
      expect(engine.resume(opId)).toBe(true);
      await settle();
      push(snapshot([card('c1', 'l1', 1, 'Renamed')]));
      await settle();
      expect(send).toHaveBeenCalledTimes(2);
      expect(engine.ops()).toHaveLength(0);
      expect(engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Renamed');
    } finally {
      dispose();
    }
  });

  it('a non-transport failure fails the op as before (no park)', async () => {
    const { engine, dispose } = makeHarness(snapshot([card('c1', 'l1', 1)]));
    try {
      await settle();
      engine.mutate({
        kind: 'update-card',
        guards: guardsFor({ kind: 'update-card', cardId: 'c1', title: 'Renamed' }),
        apply: (draft) =>
          applyBoardOp(draft, { kind: 'update-card', cardId: 'c1', title: 'Renamed' }, ''),
        send: async () => {
          throw new Error('ORB_NOT_FOUND');
        },
        echo: (durable) =>
          echoBoardOp(durable, { kind: 'update-card', cardId: 'c1', title: 'Renamed' }),
        // The real closure shape: transport parks, a catalogue raise
        // (the server SAID no) fails with an actionable message.
        parkOnTransport: (error) => !(error instanceof Error && error.message.startsWith('ORB_')),
      });
      await settle();
      expect(engine.failed()).toHaveLength(1);
      expect(engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('c1');
    } finally {
      dispose();
    }
  });

  it('replay enters under the stored id WITHOUT dispatching; resume dispatches once', async () => {
    const { engine, push, dispose } = makeHarness(snapshot([]));
    const send = vi.fn(async () => undefined);
    try {
      await settle();
      // The rehydrate: the record's op re-enters, visibly pending, and
      // nothing has sent yet (the drain owns the dispatch).
      engine.replay(
        {
          kind: 'create-card',
          guards: guardsFor({
            kind: 'create-card',
            tempId: 't1',
            listId: 'l1',
            title: 'Queued',
            position: 1,
            clientOp: 'k1',
          }),
          tempIds: tempIdsFor({
            kind: 'create-card',
            tempId: 't1',
            listId: 'l1',
            title: 'Queued',
            position: 1,
            clientOp: 'k1',
          }),
          apply: (draft) =>
            applyBoardOp(
              draft,
              {
                kind: 'create-card',
                tempId: 't1',
                listId: 'l1',
                title: 'Queued',
                position: 1,
                clientOp: 'k1',
              },
              '',
            ),
          send,
          echo: (durable) =>
            echoBoardOp(durable, {
              kind: 'create-card',
              tempId: 't1',
              listId: 'l1',
              title: 'Queued',
              position: 1,
              clientOp: 'k1',
            }),
        },
        'stored-op-id',
      );
      await settle();
      expect(engine.ops().map((op) => op.id)).toEqual(['stored-op-id']);
      expect(engine.view().cards.find((c) => c.id === 't1')?.title).toBe('Queued');
      expect(send).not.toHaveBeenCalled();
      // The drain: resume sends; the echo retires under the stored id.
      expect(engine.resume('stored-op-id')).toBe(true);
      expect(send).toHaveBeenCalledTimes(1);
      // Resume is a held-op door: nothing held, nothing re-fired.
      expect(engine.resume('stored-op-id')).toBe(false);
      push(snapshot([{ ...card('real1', 'l1', 1, 'Queued'), client_op: 'k1' }]));
      await settle();
      expect(engine.ops()).toHaveLength(0);
    } finally {
      dispose();
    }
  });

  it('the app-wide pending count tracks local in-flight ops and dies with the engine (#146)', async () => {
    const before = pendingOpCount();
    const h = makeHarness(snapshot([card('c1', 'l1', 1)]));
    try {
      await settle();
      expect(pendingOpCount()).toBe(before);
      h.engine.mutate({
        kind: 'moveCard',
        guards: ['card:c1'],
        apply: (draft) => {
          const target = draft.cards.find((c) => c.id === 'c1');
          if (target) target.list_id = 'l2';
        },
        send: deferredSend(h.sent),
        echo: (d) => d.cards.find((c) => c.id === 'c1')?.list_id === 'l2',
      });
      flush();
      // In flight → counted (the offline banner's "N changes will sync").
      expect(pendingOpCount()).toBe(before + 1);
      // The echo retires it → the count falls with the op.
      h.sent[0].resolve();
      h.push(snapshot([card('c1', 'l2', 1)]));
      await settle();
      expect(pendingOpCount()).toBe(before);
    } finally {
      h.dispose();
    }
    // Disposal releases the registry entry even with an op still in
    // flight: the banner must not count a dead route's memory ops.
    const h2 = makeHarness(snapshot([]));
    try {
      await settle();
      h2.engine.mutate({
        kind: 'moveCard',
        guards: ['card:c1'],
        apply: () => {},
        send: deferredSend(h2.sent),
        echo: () => false,
      });
      flush();
      expect(pendingOpCount()).toBe(before + 1);
    } finally {
      h2.dispose();
    }
    expect(pendingOpCount()).toBe(before);
  });
});

// ── #145: per-op failure classification + exponential backoff ──────────────
// A failed send is not one kind of thing: a network blip re-sends on a
// backoff schedule while the op stays pending; a terminal refusal (a
// 403, a validation error) fails at once; a 429 waits at least as long
// as the server asked. Only writes a replay can never duplicate
// auto-retry (retry-policy.test.ts pins the per-kind registry).

describe('#145: failure classification + backoff', () => {
  /** settle() under fake timers: advance 0ms (fires due 0ms timers and
   *  drains the microtask queue between them), then flush effects. */
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(0);
    flush();
  };

  /** The rename op the classification tests send: idempotent, exactly
   *  like the registry builds it for update-card. */
  const renameSpec = (send: () => Promise<unknown>) => ({
    kind: 'update-card',
    guards: guardsFor({ kind: 'update-card', cardId: 'c1', title: 'Renamed' }),
    apply: (draft: BoardSnapshot) =>
      applyBoardOp(draft, { kind: 'update-card', cardId: 'c1', title: 'Renamed' }, ''),
    send,
    echo: (durable: BoardSnapshot) =>
      echoBoardOp(durable, { kind: 'update-card', cardId: 'c1', title: 'Renamed' }),
    idempotent: true,
  });

  it('a flaky network ends with the op applied and nothing shown failed', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      let calls = 0;
      const send = vi.fn(async () => {
        calls += 1;
        // A deterministic share of failed attempts: 2 of every 3
        // sends drop at the transport level, the rest land.
        if (calls % 3 !== 0) throw new TypeError('Failed to fetch');
      });
      h.engine.mutate(renameSpec(send));
      await tick();
      // Not failed — PENDING through the blips (the card keeps its
      // local edit; no toast, no revert).
      expect(h.engine.failed()).toHaveLength(0);
      expect(h.engine.saving()).toBe(true);
      expect(h.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Renamed');
      // Drive the backoff until the third attempt sticks. Small steps:
      // the echo follows the ACK promptly, as it does live.
      for (let i = 0; send.mock.calls.length < 3 && i < 40; i += 1) {
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(send).toHaveBeenCalledTimes(3);
      expect(h.engine.failed()).toHaveLength(0);
      // The echo retires the op — the write is applied exactly once.
      h.push(snapshot([card('c1', 'l1', 1, 'Renamed')]));
      await tick();
      expect(h.engine.ops()).toHaveLength(0);
      expect(h.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Renamed');
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('a 30% packet loss still lands the write — eventually, once', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      // A seeded PRNG (mulberry32): a deterministic ~30%-drop sequence —
      // every CI run sees the same weather, at a real random share.
      let seed = 0x145;
      const random = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      let acked = 0;
      const send = vi.fn(async () => {
        // The packet drops at the transport level ~30% of the time.
        if (random() < 0.3) throw new TypeError('Failed to fetch');
        acked += 1;
      });
      h.engine.mutate(renameSpec(send));
      await tick();
      // Drive the backoff until the write lands — it must, whatever the
      // loss share, because the schedule never gives up.
      for (let i = 0; acked === 0 && i < 200; i += 1) {
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(acked).toBe(1); // the write landed
      expect(send.mock.calls.length).toBeGreaterThan(1); // retries carried it there
      expect(h.engine.failed()).toHaveLength(0); // never shown failed through the blips
      // The echo retires the op — applied exactly once, never duplicated.
      h.push(snapshot([card('c1', 'l1', 1, 'Renamed')]));
      await tick();
      expect(h.engine.ops()).toHaveLength(0);
      expect(h.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('Renamed');
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('the wait doubles on each failed attempt (1s, 2s, 4s)', async () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.999);
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      const send = vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      h.engine.mutate(renameSpec(send));
      await tick();
      expect(send).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(send).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(send).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(send).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(send).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(send).toHaveBeenCalledTimes(4);
    } finally {
      h?.dispose();
      random.mockRestore();
      vi.useRealTimers();
    }
  });

  it('an attempt that lands after a long backoff is not judged stale', async () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.999);
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      let calls = 0;
      const send = vi.fn(async () => {
        calls += 1;
        if (calls <= 7) throw new TypeError('Failed to fetch');
      });
      h.engine.mutate(renameSpec(send));
      for (let i = 0; send.mock.calls.length < 8 && i < 400; i += 1) {
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(send).toHaveBeenCalledTimes(8);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(h.engine.failed()).toHaveLength(0);
      expect(h.engine.saving()).toBe(true);
    } finally {
      h?.dispose();
      random.mockRestore();
      vi.useRealTimers();
    }
  });

  it('a teammate’s relayed change does not drop a write waiting to retry', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      let calls = 0;
      const send = vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw new TypeError('Failed to fetch');
      });
      h.engine.mutate({ ...renameSpec(send), writes: ['title'] });
      await tick();
      h.engine.applyRemote({ ...renameSpec(send), send: undefined }, 'teammate-op');
      await vi.advanceTimersByTimeAsync(RETRY_CAP_MS);
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('a teammate’s relayed change does not drop a queued write being re-sent', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      let calls = 0;
      let refuse: ((error: Error) => void) | undefined;
      // Offline first (parked), then on the wire when the relay arrives.
      const send = vi.fn(() => {
        calls += 1;
        if (calls === 1) return Promise.reject(new TypeError('Failed to fetch'));
        return new Promise<void>((_, reject) => (refuse = reject));
      });
      const opId = h.engine.mutate({
        ...renameSpec(send),
        writes: ['title'],
        parkOnTransport: (error) => error instanceof TypeError,
      });
      await tick();
      expect(h.engine.resume(opId)).toBe(true);
      h.engine.applyRemote({ ...renameSpec(send), send: undefined }, 'teammate-op');
      flush();
      refuse!(new Error('ORB_CONFLICT'));
      await tick();
      expect(h.engine.failed().map((op) => op.id)).toEqual([opId]);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('a relayed change keeps an edit still parked behind its create', async () => {
    vi.useFakeTimers();
    const h = makeHarness(snapshot([]));
    try {
      await tick();
      // A create held while offline, and an edit waiting for its id.
      h.engine.replay(
        {
          kind: 'create-card',
          guards: ['tmp-1'],
          tempIds: ['tmp-1'],
          writes: ['create'],
          apply: (draft) => {
            draft.cards.push(card('tmp-1', 'l1', 1, 'New'));
          },
          send: () => new Promise<void>(() => {}),
          echo: () => false,
        },
        'create-op',
      );
      flush();
      const rename = h.engine.mutate({
        kind: 'update-card',
        guards: ['tmp-1'],
        awaits: ['tmp-1'],
        writes: ['title'],
        apply: () => {},
        send: async () => {},
        echo: () => false,
      });
      flush();
      // A comment on the same card arrives as a relayed prediction.
      h.engine.applyRemote(
        { kind: 'comment-created', guards: ['tmp-1'], apply: () => {}, echo: () => false },
        'comment-op',
      );
      flush();
      expect(h.engine.ops().some((op) => op.id === rename)).toBe(true);
    } finally {
      h.dispose();
      vi.useRealTimers();
    }
  });

  it('a newer change to another field keeps the write waiting to retry', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      let calls = 0;
      const first = vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw new TypeError('Failed to fetch');
      });
      h.engine.mutate({ ...renameSpec(first), writes: ['title'] });
      await tick();
      h.engine.mutate({ ...renameSpec(vi.fn(async () => {})), writes: ['priority'] });
      await vi.advanceTimersByTimeAsync(RETRY_CAP_MS);
      expect(first).toHaveBeenCalledTimes(2);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('a retry that ends in a refusal can still be retried by hand', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      let calls = 0;
      const send = vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw new TypeError('Failed to fetch');
        throw new OrbitError('FORBIDDEN', 'you don’t have access to do that');
      });
      const id = h.engine.mutate(renameSpec(send));
      await tick();
      await vi.advanceTimersByTimeAsync(RETRY_CAP_MS);
      expect(h.engine.failed()).toHaveLength(1);
      h.engine.retry(id);
      await tick();
      expect(send).toHaveBeenCalledTimes(3);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('a 403 goes to failed at once — no retry, ever', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      const send = vi.fn(async () => {
        throw new OrbitError('FORBIDDEN', 'you don’t have access to do that');
      });
      h.engine.mutate(renameSpec(send));
      await tick();
      expect(send).toHaveBeenCalledTimes(1);
      const failed = h.engine.failed();
      expect(failed).toHaveLength(1);
      expect(failed[0]!.code).toBe('FORBIDDEN');
      // The revert ran: the durable state won again.
      expect(h.engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('c1');
      // A terminal refusal never re-sends — not later, not ever.
      await vi.advanceTimersByTimeAsync(5 * RETRY_CAP_MS);
      expect(send).toHaveBeenCalledTimes(1);
      expect(h.engine.failed()).toHaveLength(1);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('a 429 with Retry-After waits at least that long before re-sending', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      let calls = 0;
      const send = vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          throw new OrbitError('RATE_LIMITED', 'too many requests', {
            code: 'RATE_LIMITED',
            message: 'too many requests',
            // The server's own window — the raise site's Retry-After.
            retry_after_ms: 5_000,
          });
        }
      });
      h.engine.mutate(renameSpec(send));
      await tick();
      expect(send).toHaveBeenCalledTimes(1);
      // Pending, not failed, while the server's window runs.
      expect(h.engine.failed()).toHaveLength(0);
      expect(h.engine.saving()).toBe(true);
      // 1ms short of the window: still waiting.
      await vi.advanceTimersByTimeAsync(4_999);
      expect(send).toHaveBeenCalledTimes(1);
      // The window elapses: the re-send fires, and the echo retires it.
      await vi.advanceTimersByTimeAsync(1);
      expect(send).toHaveBeenCalledTimes(2);
      expect(h.engine.failed()).toHaveLength(0);
      h.push(snapshot([card('c1', 'l1', 1, 'Renamed')]));
      await tick();
      expect(h.engine.ops()).toHaveLength(0);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('a replay-unsafe write never auto-retries after an ambiguous failure', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      const send = vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      // comment-created has NO idempotent flag — its client_op has no
      // server-side dedup, so a replay could double-write the row.
      const payload = {
        kind: 'comment-created',
        tempId: 't2',
        cardId: 'c1',
        body: 'looks fixed',
        author: 'Tejus',
        authorId: 'u1',
        avatarUrl: null,
        createdAt: '2026-12-04T00:00:00Z',
        clientOp: 'co-2',
        countBefore: 0,
      } as const;
      h.engine.mutate({
        kind: payload.kind,
        guards: guardsFor(payload),
        tempIds: tempIdsFor(payload),
        apply: (draft) => applyBoardOp(draft, payload, payload.createdAt),
        send,
        echo: (durable) => echoBoardOp(durable, payload),
      });
      await tick();
      expect(h.engine.failed()).toHaveLength(1);
      // The blip is retryable, but the write is not safe to repeat: one
      // attempt, no auto-retry.
      await vi.advanceTimersByTimeAsync(2 * RETRY_CAP_MS);
      expect(send).toHaveBeenCalledTimes(1);
      expect(h.engine.failed()).toHaveLength(1);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });

  it('the sweep never stales an op that is waiting out its backoff', async () => {
    vi.useFakeTimers();
    let h: ReturnType<typeof makeHarness> | undefined;
    try {
      h = makeHarness(snapshot([card('c1', 'l1', 1)]));
      await tick();
      const send = vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      h.engine.mutate(renameSpec(send));
      await tick();
      // Far past the 40s staleness bound: the op is SCHEDULED, not
      // wedged — it stays pending, never failed, and keeps re-sending.
      await vi.advanceTimersByTimeAsync(90_000);
      expect(send.mock.calls.length).toBeGreaterThan(3);
      expect(h.engine.failed()).toHaveLength(0);
      expect(h.engine.ops().every((op) => op.status === 'inFlight')).toBe(true);
      expect(h.engine.saving()).toBe(true);
    } finally {
      h?.dispose();
      vi.useRealTimers();
    }
  });
});

// ── guard keys are entity keys (#134, L3 rule 6) ───────────────────────────

describe('guardsFor mints entity-keyed guards', () => {
  it('a card op guards its store row under `card:<id>`', () => {
    expect(guardsFor({ kind: 'move-card', cardId: 'c1', listId: 'l2', position: 3 })).toEqual([
      'card:c1',
    ]);
    expect(guardsFor({ kind: 'update-card', cardId: 'c1', title: 'x' })).toEqual(['card:c1']);
    expect(
      guardsFor({ kind: 'resolve-card', cardId: 'c1', resolved: true, at: 't', by: 'u' }),
    ).toEqual(['card:c1']);
    expect(
      guardsFor({
        kind: 'comment-created',
        tempId: 'm1',
        cardId: 'c1',
        body: 'hi',
        author: 'u',
        authorId: 'u',
        avatarUrl: null,
        createdAt: 't',
        clientOp: 'co',
        countBefore: 0,
      }),
    ).toEqual(['card:c1']);
  });

  it('a list op guards its store row under `list:<id>`; the board row keeps its sentinel', () => {
    expect(guardsFor({ kind: 'update-list', listId: 'l1', name: 'x' })).toEqual(['list:l1']);
    expect(guardsFor({ kind: 'delete-list', listId: 'l1' })).toEqual(['list:l1']);
    expect(guardsFor({ kind: 'update-board', name: 'x' })).toEqual(['board']);
  });

  it('a create guards its RAW temp id — the store never carries a provisional row', () => {
    expect(
      guardsFor({
        kind: 'create-card',
        tempId: 'temp-1',
        listId: 'l1',
        title: 'x',
        position: 1,
        clientOp: 'co',
      }),
    ).toEqual(['temp-1']);
    expect(
      guardsFor({ kind: 'create-list', tempId: 'temp-1', name: 'x', position: 1, clientOp: 'co' }),
    ).toEqual(['temp-1']);
  });
});
