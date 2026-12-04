// The persisted-outbox controller for BOARD CARD ops (#144, ADR-0023):
// create, update, move and resolve queue durably; every other board op
// keeps the pre-#144 in-memory semantics (remaining work, tracked on
// the card).
//
// What it does, in order (the acceptance flow):
//   enqueue  — runOp persists the serialisable payload BEFORE dispatch
//              (a crash anywhere after this keeps the edit) and marks
//              the op park-on-transport.
//   rehydrate — once the board's first durable snapshot resolves, every
//              queued record re-enters the engine under its stored id:
//              re-applied optimistically (visible as pending), guarded,
//              but NOT dispatched.
//   drain    — a Web Lock elects ONE drainer per (user, board) across
//              tabs; the holder walks the queue in enqueue order,
//              dispatching one op at a time. Non-holders never send —
//              their copies retire on the durable echo, and a holder
//              that dies releases the lock to a queued requester.
//   resolve  — a record is deleted the moment its op's ACK lands (the
//              write is durable then, an echo earlier than the echo),
//              and the reconcile sweep below catches the remaining ways
//              an op leaves the list (dismissal, supersede). The
//              kill-mid-request case is the point: the re-sent create
//              carries the same client_op, and the server's idempotent
//              create (#144's migration) answers with the existing row.
//
// The ops are serialisable by construction — the payloads already
// travel the realtime relay — and the closures are REBUILT through the
// registry (board-ops.ts), never stored.
//
// #145 adds the retry policy on top: a RETRYABLE failure (network, 5xx,
// RATE_LIMITED — retry-policy.ts) of an IDEMPOTENT op never fails — the
// engine re-sends it on an exponential backoff with jitter (the op stays
// pending, peers keep the prediction), and the drain additionally wakes
// on focus/visibility (Background Sync is deliberately out of scope
// here — a separate fix owns the service worker).
import { createEffect, onCleanup } from 'solid-js';
import { isServer } from '@solidjs/web';

import type { BoardSnapshot } from './boards';
import {
  applyBoardOp,
  describeBoardOp,
  echoBoardOp,
  guardsFor,
  isIdempotentBoardOp,
  tempIdsFor,
  type BoardOpPayload,
} from './board-ops';
import type { Engine, OpSpec } from './sync';
import { errorCodeOf } from './errors/catalogue';
import { classifyFailure } from './retry-policy';
import { connectivity, onConnectivityChange } from './offline-state';
import {
  outboxBumpAttempts,
  outboxDepth,
  outboxEnqueue,
  outboxList,
  outboxRemove,
  outboxRemoveAsync,
  type OutboxRecord,
} from './outbox-store';

/** The card kinds this slice persists (the card's scope: card ops
 *  first). Everything else runs the pre-#144 path. */
const PERSISTED_KINDS: ReadonlySet<string> = new Set([
  'create-card',
  'update-card',
  'move-card',
  'resolve-card',
]);

/** The queue-depth warning threshold surfacing (ADR-0022 point 3). */
const OUTBOX_WARN_AT = 400;

/** A parked op re-arms the drain at this cadence: connectivity may not
 *  FLIP back (the tracker already said online when a flaky hop dropped
 *  the send), so the queue retries on its own until a pass sticks. */
const PARK_RETRY_MS = 10_000;

/** A transport-level failure — the request never reached a real server
 *  answer. A catalogue raise (errorCodeOf) is the server SAYING no:
 *  those fail the op with an actionable message and never park
 *  (ADR-0022's conflict policy). A verdict below "online" parks
 *  anything else; the tracker (offline-state.ts, #147) already fused
 *  the browser's claim, the socket and the heartbeat, so lie-fi is
 *  caught here too. */
export function isTransportError(error: unknown): boolean {
  if (errorCodeOf(error)) return false;
  if (connectivity() !== 'online') return true;
  const message = `${(error as { message?: unknown })?.message ?? ''}`.toLowerCase();
  return (
    message.includes('failed to fetch') ||
    message.includes('fetch failed') ||
    message.includes('load failed') ||
    message.includes('network') ||
    message.includes('internet connection')
  );
}

/** The server calls, injected so tests drive the drain without a
 *  database (the route passes the real ones from boards.ts). */
export type CardSends = {
  createCard: (listId: string, title: string, clientOp: string) => Promise<unknown>;
  moveCard: (cardId: string, listId: string, position: number) => Promise<unknown>;
  updateCard: (
    cardId: string,
    patch: Record<string, unknown>,
    clientOp: string | null,
  ) => Promise<unknown>;
  resolveCard: (cardId: string) => Promise<unknown>;
  unresolveCard: (cardId: string) => Promise<unknown>;
};

/** The Web Locks API surface the drain uses (navigator.locks in
 *  production; a test double in vitest). */
export interface LockManagerLike {
  request(
    name: string,
    options: { mode: 'exclusive' | 'shared' },
    callback: () => Promise<void>,
  ): Promise<void>;
}

export type BoardOutbox = {
  /** Wrap a fresh op: persists the record (card kinds) and returns the
   *  engine spec with settle tracking + park-on-transport attached. */
  spec: (
    payload: BoardOpPayload,
    send: () => Promise<unknown>,
    opId: string,
  ) => OpSpec<BoardSnapshot>;
  /** Run a drain pass now (connectivity flips and the retry timer do
   *  this in production; tests drive reconnection through it). */
  kick: () => void;
};

/** Rebuild a card op's send from its stored payload — the closures are
 *  never persisted, always rebuilt (the registry contract). The temp-id
 *  fallbacks mirror the live route exactly: an update on a provisional
 *  row sends the temp id plus its create's client_op, and
 *  mcp_update_card resolves the durable row by it. */
function sendFor(payload: BoardOpPayload, sends: CardSends, view: () => BoardSnapshot) {
  switch (payload.kind) {
    case 'create-card':
      return () => sends.createCard(payload.listId, payload.title, payload.clientOp);
    case 'move-card':
      // A move's fractional position is neighbour-RELATIVE by
      // construction (the planner's midpoints), so the stored position
      // IS the rebase against the current neighbours: unmoved cards
      // still sort around it, moved ones took new positions elsewhere,
      // and a rare tie heals on the next drag (ADR-0022's rebase rule).
      return () => sends.moveCard(payload.cardId, payload.listId, payload.position);
    case 'update-card':
      return () => {
        const clientOp =
          payload.clientOp ?? view().cards.find((c) => c.id === payload.cardId)?.client_op ?? null;
        return sends.updateCard(
          payload.cardId,
          {
            ...(payload.title !== undefined ? { title: payload.title } : {}),
            ...(payload.description !== undefined ? { description: payload.description } : {}),
            ...(payload.priority !== undefined ? { priority: payload.priority } : {}),
            ...(payload.tags !== undefined ? { tagIds: payload.tags.map((tag) => tag.id) } : {}),
            ...(payload.assignees !== undefined ? { assignees: payload.assignees } : {}),
          },
          clientOp,
        );
      };
    case 'resolve-card':
      return () =>
        payload.resolved ? sends.resolveCard(payload.cardId) : sends.unresolveCard(payload.cardId);
    default:
      return undefined;
  }
}

/** What an op writes (the engine's supersede rule): an update names its
 *  fields, so a priority change never drops a queued rename, and a list
 *  or board description change never drops a rename waiting to retry. */
function writesFor(payload: BoardOpPayload): string[] | undefined {
  switch (payload.kind) {
    case 'create-card':
      return ['create'];
    case 'move-card':
      return ['place'];
    case 'resolve-card':
      return ['resolved'];
    case 'update-card':
      return (['title', 'description', 'priority', 'tags', 'assignees'] as const).filter(
        (field) => payload[field] !== undefined,
      );
    case 'update-list':
      return (['name', 'description'] as const).filter((field) => payload[field] !== undefined);
    case 'update-board':
      return (['name', 'description', 'accessDelegation'] as const).filter(
        (field) => payload[field] !== undefined,
      );
    default:
      return undefined;
  }
}

/** Build the full engine spec for a card payload — the same registry
 *  closures the live route assembles in runOp. The create carries the
 *  ACK/echo resolvers (#230's awaits machinery) so a provisional edit
 *  parked behind it dispatches the moment the durable id mints; the
 *  edit on a provisional row awaits its create instead of superseding
 *  it — the offline create+edit queue then drains in order (#144). */
export function cardOpSpec(
  payload: BoardOpPayload,
  view: () => BoardSnapshot,
  send?: () => Promise<unknown>,
): OpSpec<BoardSnapshot> {
  const awaits =
    payload.kind === 'update-card' && payload.awaitsCard ? [payload.awaitsCard] : undefined;
  const resolveAck =
    payload.kind === 'create-card'
      ? (ack: unknown) => {
          const durableId = typeof ack === 'string' ? ack : undefined;
          return durableId ? { [payload.tempId]: durableId } : {};
        }
      : undefined;
  const resolveIds =
    payload.kind === 'create-card'
      ? (durable: BoardSnapshot) => {
          const found = durable.cards.find((c) => c.client_op === payload.clientOp)?.id;
          return found ? { [payload.tempId]: found } : {};
        }
      : undefined;
  return {
    kind: payload.kind,
    guards: guardsFor(payload),
    tempIds: tempIdsFor(payload),
    writes: writesFor(payload),
    ...(awaits ? { awaits } : {}),
    ...(resolveAck ? { resolveAck } : {}),
    ...(resolveIds ? { resolveIds } : {}),
    describe: () => describeBoardOp(payload, view()),
    apply: (draft) => applyBoardOp(draft, payload, new Date().toISOString()),
    ...(send ? { send } : {}),
    echo: (durable) => echoBoardOp(durable, payload),
    // #145 — only a write a replay can never duplicate auto-retries.
    idempotent: isIdempotentBoardOp(payload),
  };
}

/** The rehydrate wrapper: a REPLAYED op may re-enter after its local
 *  apply already ran (the pre-reload apply survived in the loaded
 *  session, or the durable snapshot already carries the create). A
 *  create's re-apply would push a SECOND temp row — skip when the row
 *  is already there; every other kind's apply is an idempotent set. */
function replaySpec(
  payload: BoardOpPayload,
  view: () => BoardSnapshot,
  send: () => Promise<unknown>,
): OpSpec<BoardSnapshot> {
  const spec = cardOpSpec(payload, view, send);
  if (payload.kind !== 'create-card') return spec;
  return {
    ...spec,
    apply: (draft) => {
      if (draft.cards.some((c) => c.id === payload.tempId)) return;
      applyBoardOp(draft, payload, new Date().toISOString());
    },
  };
}

export function createBoardOutbox(options: {
  engine: Engine<BoardSnapshot>;
  view: () => BoardSnapshot;
  boardId: () => string;
  userId: () => string | null | undefined;
  sends: CardSends;
  /** Test seam: the Web Lock manager (production: navigator.locks). */
  locks?: LockManagerLike;
  /** Test seam: the queue crossed ADR-0022's warning threshold. */
  onQueueWarning?: (depth: number) => void;
  /** The author's fail relay: drops the prediction on PEERS when this
   *  op's write truly failed. A transport PARK does not fire it — the
   *  edit is still queued and will land. */
  failRelay?: (opId: string) => void;
}): BoardOutbox {
  const { engine, view, sends } = options;
  // SSR never queues, but the effects below are NOT gated by isServer:
  // createEffect consumes a hydration child id, and skipping it on the
  // server shifts every later key, leaving the board hydrated detached
  // (see sync.ts, #234 and #229). The server discards the effect bodies;
  // only what would touch browser state is guarded.

  const locks: LockManagerLike | undefined =
    options.locks ?? (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;

  // ── the controller's mirror of the queue ─────────────────────────────
  // Records this controller has seen. parkOnTransport consults it: an
  // op with NO record must fail like today, never park.
  const records = new Map<string, OutboxRecord>();
  // Op ids this controller replayed or saw park — the drain's candidates.
  const heldHere = new Set<string>();
  // Settle signals per op: the drain awaits them to keep queue order.
  const settles = new Map<string, 'ack' | 'park' | 'fail'>();
  const waiters = new Map<string, Set<() => void>>();
  const notifySettled = (id: string, outcome: 'ack' | 'park' | 'fail') => {
    settles.set(id, outcome);
    for (const waiter of waiters.get(id) ?? []) waiter();
    waiters.delete(id);
  };
  const awaitSettled = (id: string) =>
    new Promise<void>((resolve) => {
      if (settles.has(id)) return resolve();
      const set = waiters.get(id) ?? new Set();
      set.add(resolve);
      waiters.set(id, set);
    });

  let disposed = false;
  // The signed-in user, mirrored by the boot effect below. options.userId
  // reads an async memo, which throws outside a tracking scope until it
  // resolves (a client navigation to the board), so nothing else reads it.
  let currentUser: string | null = null;

  /** The park rule, shared by the fresh and replayed paths: only a
   *  durably-queued op parks, and parking hands the op back to the
   *  drain as its candidate again once connectivity returns. */
  const parkIfQueued = (opId: string) => (error: unknown) => {
    if (!records.has(opId) || !isTransportError(error)) return false;
    heldHere.add(opId);
    return true;
  };

  /** #145 — will the engine HOLD this op on this failure (schedule its
   *  backoff) instead of failing it? The engine's gate and the fail
   *  relay's decision must agree: peers drop the prediction only when
   *  the op actually fails — a blip-backed-off op is still pending and
   *  its write will land, so the prediction must survive on peers. */
  const engineHolds = (payload: BoardOpPayload) => (error: unknown) =>
    classifyFailure(error).retryable && isIdempotentBoardOp(payload);

  /** Wrap a send so the drain can await its settle: 'ack' (the record
   *  is deleted DURABLY before the settle fires — the next tab's pass
   *  must not see an ACKed record), 'park' for a transport failure (the
   *  queue holds it for the next pass), 'fail' for a server rejection
   *  (surfaced by the engine, not retried). The author's fail relay
   *  fires only on a true failure — a parked op's prediction on peers
   *  must survive until the write finally lands, and a backed-off one
   *  (#145) is not a failure at all. */
  const trackSend =
    (opId: string, send: () => Promise<unknown>, willRetry?: (error: unknown) => boolean) =>
    async () => {
      try {
        const ack = await send();
        const userId = currentUser;
        if (userId && records.delete(opId)) {
          // The write landed: a failing cleanup must not fail the op. A
          // leftover record is dropped or deduplicated on the next boot.
          await outboxRemoveAsync(userId, opId).catch(() => {});
        }
        notifySettled(opId, 'ack');
        return ack;
      } catch (error) {
        // The park candidate: a durably-queued card op hit a TRANSPORT
        // failure — the engine parks it (parkOnTransport runs the same
        // predicate), so the queue holds it and peers keep the
        // prediction. Everything else is a true failure (a server
        // rejection, or an unpersistable kind's transport loss): the op
        // fails, and the author's peers must drop the prediction.
        const park = records.has(opId) && isTransportError(error);
        notifySettled(opId, park ? 'park' : 'fail');
        if (park) {
          // The connectivity flip is the main wake-up, but a flaky hop
          // can park a send while the tracker still says online — re-arm
          // the drain so the queue cannot wedge between verdicts.
          setTimeout(() => {
            if (!disposed) kick();
          }, PARK_RETRY_MS);
        } else if (!willRetry?.(error)) {
          options.failRelay?.(opId);
        }
        throw error;
      }
    };

  // ── enqueue (fresh ops) ──────────────────────────────────────────────
  function persistFresh(opId: string, payload: BoardOpPayload): void {
    const userId = currentUser;
    if (!userId) return;
    const record: OutboxRecord = {
      id: opId,
      userId,
      boardId: options.boardId(),
      kind: payload.kind,
      // A plain copy: a payload carrying store proxies cannot be cloned
      // into IndexedDB.
      payload: JSON.parse(JSON.stringify(payload)) as BoardOpPayload,
      enqueuedAt: Date.now(),
      attempts: 0,
    };
    // Synchronous: the send fires right after this, and a transport
    // failure must already see the record to park instead of failing.
    records.set(opId, record);
    // A write that cannot be stored is treated like a full queue.
    const stored = outboxEnqueue(record).catch(() => false);
    void stored.then(async (ok) => {
      if (!ok) {
        // The cap (ADR-0022): no record → the op keeps today's
        // fail-and-revert semantics instead of parking unpersisted.
        records.delete(opId);
        heldHere.delete(opId);
        // The send may have PARKED before this refusal landed (the
        // transport failure raced the enqueue): hand the held op back
        // — with no record, the re-send's park rule declines, so it
        // fails, reverts and surfaces exactly like pre-#144.
        engine.resume(opId);
        return;
      }
      const depth = await outboxDepth(userId);
      if (depth >= OUTBOX_WARN_AT) options.onQueueWarning?.(depth);
    });
  }

  // ── rehydrate (boot, after the first durable snapshot) ───────────────
  // The queue replays against the loaded board, not the empty boot
  // state: a move queued behind a durable card re-applies where the
  // card actually is, and an update finds its target row.
  async function rehydrate() {
    const userId = currentUser;
    if (!userId) return;
    const queued = await outboxList(userId, options.boardId());
    for (const record of queued) {
      records.set(record.id, record);
      const payload = record.payload as BoardOpPayload;
      if (typeof payload?.kind !== 'string' || !PERSISTED_KINDS.has(payload.kind)) continue;
      // The write may have LANDED before the last unload (the ACK or
      // echo beat the record's deletion): the loaded durable snapshot
      // already satisfies the echo predicate — the record is a relic,
      // drop it, never replay it.
      if (echoBoardOp(view(), payload)) {
        records.delete(record.id);
        outboxRemove(userId, record.id);
        continue;
      }
      // An op id already in the list is a live op (this boot's fresh op,
      // or a relay racing the rehydrate) — never entered twice.
      if (engine.ops().some((op) => op.id === record.id)) continue;
      const send = sendFor(payload, sends, view);
      if (!send) continue;
      const spec = replaySpec(payload, view, trackSend(record.id, send, engineHolds(payload)));
      spec.parkOnTransport = parkIfQueued(record.id);
      engine.replay(spec, record.id);
      heldHere.add(record.id);
    }
    kick();
  }
  // Once per board: the route keeps this controller when the board in the
  // URL changes, and each board's queue replays against its own snapshot.
  const rehydrated = new Set<string>();
  createEffect(
    () => {
      if (isServer) return null;
      const userId = options.userId() ?? null;
      const boardId = view().board.id || null;
      return { userId, boardId };
    },
    (ready) => {
      if (!ready || disposed) return;
      currentUser = ready.userId;
      const { userId, boardId } = ready;
      if (!userId || !boardId || boardId !== options.boardId() || rehydrated.has(boardId)) return;
      rehydrated.add(boardId);
      void rehydrate();
    },
  );

  // ── the drain: one drainer per (user, board), in queue order ─────────
  let draining = false;
  let drainAgain = false;
  const LOCK_KEY = () => `orbit-outbox:${currentUser ?? ''}:${options.boardId()}`;

  async function drainPass() {
    const userId = currentUser;
    if (!userId) return;
    // Offline (the tracker's fused verdict): nothing to send, and a
    // fetch attempt from here would only burn the attempts budget.
    if (connectivity() === 'offline') return;
    const queued = await outboxList(userId, options.boardId());
    for (const record of queued) {
      if (disposed) return;
      records.set(record.id, record);
      const op = engine.ops().find((entry) => entry.id === record.id && !entry.remote);
      if (op?.status === 'failed') continue; // the failures tray owns retries
      if (op && !heldHere.has(record.id)) continue; // sending now, or awaiting its echo
      if (!op) {
        const payload = record.payload as BoardOpPayload;
        // The write may have LANDED while the op sat parked (lie-fi
        // delivered the request, dropped the ACK): its echo retired the
        // op and the reconcile is deleting the record — never re-enter
        // an echoed op.
        if (echoBoardOp(view(), payload)) continue;
        // A live local op on the same entity owns the write — this
        // record replays on a later pass (the reconcile re-kicks).
        const guards = new Set(guardsFor(payload));
        const busy = engine
          .ops()
          .some(
            (entry) =>
              !entry.remote &&
              entry.status === 'inFlight' &&
              [...entry.guards, ...entry.tempIds].some((id) => guards.has(id)),
          );
        if (busy) continue;
        const send = sendFor(payload, sends, view);
        if (!send) continue;
        const spec = replaySpec(payload, view, trackSend(record.id, send, engineHolds(payload)));
        spec.parkOnTransport = parkIfQueued(record.id);
        engine.replay(spec, record.id);
        heldHere.add(record.id);
      }
      outboxBumpAttempts(userId, record.id);
      // An earlier park's verdict must not answer for this attempt.
      settles.delete(record.id);
      if (engine.resume(record.id)) {
        heldHere.delete(record.id);
        await awaitSettled(record.id);
      }
      // Offline parks stop the pass (queue order resumes on the next
      // kick); a server rejection is already surfaced — keep draining.
      if (settles.get(record.id) === 'park') return;
    }
  }

  async function drain() {
    if (draining) {
      drainAgain = true;
      return;
    }
    draining = true;
    try {
      if (locks) {
        // The Web Lock (#144): tabs serialize here; the lock dies with
        // its holding tab, so a crashed drainer hands the queue to the
        // next requester automatically.
        await locks.request(LOCK_KEY(), { mode: 'exclusive' }, async () => {
          await drainPass();
        });
      } else {
        await drainPass();
      }
    } catch {
      // The queue is durable — the next kick retries.
    } finally {
      draining = false;
      if (drainAgain && !disposed) {
        drainAgain = false;
        void drain();
      }
    }
  }

  function kick() {
    void drain();
  }

  // Connectivity returning is the drain's main wake-up (every queued op
  // parked when it dropped). Unsubscribed with the owner: a disposed
  // controller must never dispatch into a dead engine.
  const stopListening = isServer
    ? () => {}
    : onConnectivityChange(() => {
        if (!disposed) kick();
      });

  // #145 — the other wake-ups: a tab the user comes back to (focus, or
  // visible again) drains what quietly parked while it was hidden. The
  // service-worker Background Sync tag is deliberately NOT here (a
  // separate fix owns the worker); these cover the page-alive case.
  const wake = () => {
    if (!disposed) kick();
  };
  const stopFocusWake = isServer
    ? () => {}
    : (() => {
        const onVisible = () => {
          if (document.visibilityState === 'visible') wake();
        };
        addEventListener('focus', wake);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
          removeEventListener('focus', wake);
          document.removeEventListener('visibilitychange', onVisible);
        };
      })();

  // ── reconcile: records whose op left the list are resolved ───────────
  // Dismissed or superseded — the ACK path already deleted its own
  // records. Records are only deleted once SEEN as local engine ops,
  // so the async boot window between listing a record and entering it
  // never drops a queued edit (and another tab's relayed prediction,
  // which expires here without being durable, never deletes its
  // author's record — only a LOCAL op id is ever "seen").
  const seen = new Set<string>();
  createEffect(
    () =>
      engine
        .ops()
        .filter((op) => !op.remote)
        .map((op) => op.id)
        .join('\n'),
    (joined) => {
      const present = new Set(joined.split('\n'));
      const userId = currentUser;
      if (!userId) return;
      for (const id of [...records.keys()]) {
        if (seen.has(id) && !present.has(id)) {
          records.delete(id);
          outboxRemove(userId, id);
        }
      }
      // Settle signals of ops that left the list are spent — drop them
      // (the map would otherwise grow with every op this session).
      for (const id of [...settles.keys()]) {
        if (seen.has(id) && !present.has(id)) settles.delete(id);
      }
      for (const id of present) seen.add(id);
      // Unentered records remain (an op ahead of them was in flight):
      // the queue is not done — kick.
      if (!disposed && [...records.keys()].some((id) => !present.has(id))) kick();
    },
  );

  onCleanup(() => {
    disposed = true;
    stopListening();
    stopFocusWake();
  });

  return {
    spec: (payload, send, opId) => {
      const spec = cardOpSpec(payload, view);
      // Every kind's send carries the settle tracking (the drain only
      // awaits records, so non-card settles are write-only) and the
      // fail relay; only durably-queued card kinds park.
      spec.send = trackSend(opId, send, engineHolds(payload));
      if (PERSISTED_KINDS.has(payload.kind)) {
        persistFresh(opId, payload);
        // Park only what is durably queued; the same call tells the
        // drain this op is its candidate again once connectivity returns.
        spec.parkOnTransport = parkIfQueued(opId);
      }
      return spec;
    },
    kick,
  };
}
