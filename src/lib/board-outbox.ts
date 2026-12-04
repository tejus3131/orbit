// The persisted-outbox controller for BOARD ops (#144, ADR-0023;
// generalized to every queueable kind by #256): card create/update/
// move/resolve, comments, list create/rename/delete and the board's
// own rename/settings all queue durably. Access, role, invite, member,
// team and connection changes NEVER queue (ADR-0022's non-negotiables)
// — their surfaces stay outside this controller.
//
// What it does, in order (the acceptance flow):
//   enqueue  — runOp persists the serialisable payload BEFORE dispatch
//              (a crash anywhere after this keeps the edit) and marks
//              the op park-on-transport.
//   rehydrate — once the board's first durable snapshot resolves, every
//              queued record re-enters the engine under its stored id:
//              re-applied optimistically (visible as pending), guarded,
//              but NOT dispatched.
//   drain    — a Web Lock elects ONE drainer per user across tabs
//              (#256: the lock is the whole queue's, shared with the
//              app-wide drainer, so an open board's records and a
//              closed one's never double-send); the holder walks the
//              queue in enqueue order, dispatching one op at a time.
//              Non-holders never send — their copies retire on the
//              durable echo, and a holder that dies releases the lock
//              to a queued requester.
//   resolve  — a record is deleted the moment its op's ACK lands (the
//              write is durable then, an echo earlier than the echo),
//              and the reconcile sweep below catches the remaining ways
//              an op leaves the list (dismissal, supersede). The
//              kill-mid-request case is the point: the re-sent create
//              carries the same client_op, and the server's idempotent
//              create (#144's migration) answers with the existing row.
//              A create's ACK also RESOLVES its minted id into the
//              follower records still queued behind it (#256 — a
//              rename of a list created offline sends the durable id
//              the create minted, never the temp one).
//
// Records whose write is owned elsewhere are left alone: a live author
// in this process (the card drawer's comment engine, the board chat —
// the registry in outbox-authors.ts) sends and ACKs its own record; the
// app-wide drainer sends what no live surface owns (closed boards, the
// dashboard's board create/delete).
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
//
// #267 adds one place per failure: a non-retryable refusal of the
// FIRST send of a fresh op never enters the queue (the toast owns it),
// and a refusal of a queued re-send never reaches the engine's failure
// surfaces (the queue panel owns it — see lib/refusal-surface.ts).
import { createEffect, flush, onCleanup } from 'solid-js';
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
import { refusalKeptByQueue, type RequeuedSend } from './refusal-surface';
import { boardQueueSentence } from './board-queue-sentence';
import { connectivity, onConnectivityChange } from './offline-state';
import {
  BOARD_QUEUE_KINDS,
  SINGLE_SENDER_KINDS,
  SENDING_TTL_MS,
  claimAuthor,
  hasLiveAuthor,
  isAuthRefusal,
  isTransportError,
  markedSending,
  markSending,
  outboxLockKey,
  refusalReason,
  registerOpenBoard,
  registerQueueCancel,
  registerQueuePoke,
  releaseAuthor,
  releaseOpenBoard,
  resolveTempIntoFollowers,
  unmarkSending,
  isSending,
  takeRetry,
  wasCancelled,
} from './outbox-authors';
export { isTransportError } from './outbox-authors';
import {
  outboxBumpAttempts,
  outboxDepth,
  outboxEnqueue,
  outboxList,
  outboxRemove,
  outboxRemoveAsync,
  outboxUpdate,
  type OutboxRecord,
} from './outbox-store';

/** The board kinds this controller persists (#256: every authorable
 *  board write). 'delete-card' is a kept relay kind with no write path
 *  (0059) — nothing mints one. Records owned by another surface (the
 *  card drawer's live comments) are skipped via the live-author
 *  registry, not by kind. */
const PERSISTED_KINDS: ReadonlySet<string> = BOARD_QUEUE_KINDS;

/** The queue-depth warning threshold surfacing (ADR-0022 point 3). */
const OUTBOX_WARN_AT = 400;

/** A parked op re-arms the drain at this cadence: connectivity may not
 *  FLIP back (the tracker already said online when a flaky hop dropped
 *  the send), so the queue retries on its own until a pass sticks. */
const PARK_RETRY_MS = 10_000;

/** The server calls, injected so tests drive the drain without a
 *  database (the route passes the real ones from boards.ts). #256 adds
 *  the list/board/comment sends and the `expected` channel: what the
 *  user saw when they acted (a move's previous list, an update's
 *  previous values), threaded from the record through every send —
 *  #257's server-side conflict check consumes it. */
export type CardSends = {
  createCard: (listId: string, title: string, clientOp: string) => Promise<unknown>;
  /** `expected` carries the previous list ({ list_id }) — #257 hands it
   *  to the server's conflict check; today the server call ignores it. */
  moveCard: (
    cardId: string,
    listId: string,
    position: number,
    expected?: { list_id?: string },
  ) => Promise<unknown>;
  /** `expected` carries the previous values of the changed fields —
   *  #257 hands it to the server's conflict check. */
  updateCard: (
    cardId: string,
    patch: Record<string, unknown>,
    clientOp: string | null,
    expected?: Record<string, unknown>,
  ) => Promise<unknown>;
  resolveCard: (cardId: string) => Promise<unknown>;
  unresolveCard: (cardId: string) => Promise<unknown>;
  createList: (boardId: string, name: string, clientOp: string) => Promise<unknown>;
  updateList: (listId: string, patch: { name?: string; description?: string }) => Promise<unknown>;
  deleteList: (listId: string) => Promise<unknown>;
  updateBoard: (
    boardId: string,
    patch: { name?: string; description?: string; accessDelegation?: boolean },
  ) => Promise<unknown>;
  addComment: (
    cardId: string,
    body: string,
    clientOp: string,
    cardClientOp: string | null,
  ) => Promise<unknown>;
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
  /** Wrap a fresh op: persists the record (queueable kinds) with its
   *  enqueue-time summary + expected state, and returns the engine
   *  spec with settle tracking + park-on-transport attached. */
  spec: (
    payload: BoardOpPayload,
    send: () => Promise<unknown>,
    opId: string,
    /** #256 — what the user saw when they acted (a move's previous
     *  list, an update's previous field values); #257's server-side
     *  conflict check consumes it. */
    expected?: unknown,
  ) => OpSpec<BoardSnapshot>;
  /** Run a drain pass now (connectivity flips and the retry timer do
   *  this in production; tests drive reconnection through it). */
  kick: () => void;
};

/** Rebuild a board op's send from its stored record — the closures are
 *  never persisted, always rebuilt (the registry contract). The temp-id
 *  fallbacks mirror the live route exactly: an update on a provisional
 *  row sends the temp id plus its create's client_op, and
 *  mcp_update_card resolves the durable row by it. The view is optional
 *  (#256): the app drainer rebuilds sends without a mounted engine, and
 *  a replayed record carries the create's stamp itself. */
export function sendFor(
  record: OutboxRecord,
  sends: CardSends,
  view?: () => BoardSnapshot,
  boardId?: () => string,
): (() => Promise<unknown>) | undefined {
  const payload = record.payload as BoardOpPayload;
  if (typeof payload?.kind !== 'string') return undefined;
  switch (payload.kind) {
    case 'create-card':
      return () => sends.createCard(payload.listId, payload.title, payload.clientOp);
    case 'move-card': {
      const expected = record.expected as { list_id?: string } | undefined;
      // A move's fractional position is neighbour-RELATIVE by
      // construction (the planner's midpoints), so the stored position
      // IS the rebase against the current neighbours: unmoved cards
      // still sort around it, moved ones took new positions elsewhere,
      // and a rare tie heals on the next drag (ADR-0022's rebase rule).
      return () =>
        // #257 (ADR-0025): `expected` — the list the user saw the card in
        // when they dragged it — rides the send; the server's
        // compare-and-move refuses with CONFLICT when a teammate moved
        // the card elsewhere first, keeping their placement.
        sends.moveCard(payload.cardId, payload.listId, payload.position, expected);
    }
    case 'update-card':
      return () => {
        const clientOp =
          payload.clientOp ??
          view?.().cards.find((c) => c.id === payload.cardId)?.client_op ??
          null;
        const expected = record.expected as Record<string, unknown> | undefined;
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
          // #257 (ADR-0025): `expected` — the previous values of the
          // changed fields — rides the send; the server compares and
          // refuses with CONFLICT when a teammate changed one first,
          // keeping their change.
          expected,
        );
      };
    case 'resolve-card':
      return () =>
        payload.resolved ? sends.resolveCard(payload.cardId) : sends.unresolveCard(payload.cardId);
    case 'create-list':
      return () =>
        sends.createList(boardId ? boardId() : record.boardId, payload.name, payload.clientOp);
    case 'update-list':
      return () =>
        sends.updateList(payload.listId, {
          ...(payload.name !== undefined ? { name: payload.name } : {}),
          ...(payload.description !== undefined ? { description: payload.description } : {}),
        });
    case 'delete-list':
      return () => sends.deleteList(payload.listId);
    case 'update-board':
      return () =>
        sends.updateBoard(boardId ? boardId() : record.boardId, {
          ...(payload.name !== undefined ? { name: payload.name } : {}),
          ...(payload.description !== undefined ? { description: payload.description } : {}),
          ...(payload.accessDelegation !== undefined
            ? { accessDelegation: payload.accessDelegation }
            : {}),
        });
    case 'comment-created':
      // The drawer's live send carried the card's create stamp when the
      // card was provisional; the record keeps it (a superset of the
      // registry payload — the panels store their send-only extras on
      // it), so a takeover (the drain, the app drainer) resolves the
      // card server-side exactly the same way.
      return () =>
        sends.addComment(
          payload.cardId,
          payload.body,
          payload.clientOp,
          (payload as { cardClientOp?: string | null }).cardClientOp ?? null,
        );
    default:
      return undefined;
  }
}

/** What an op writes (the engine's supersede rule): an update names its
 *  fields, so a priority change never drops a queued rename, and a list
 *  or board description change never drops a rename waiting to retry.
 * #256: a create names 'create' (a follow-up on the provisional row
 * parks behind it instead of superseding it), and each comment names
 * its OWN key — two comments on one card are two writes, neither may
 * drop the other. */
function writesFor(payload: BoardOpPayload): string[] | undefined {
  switch (payload.kind) {
    case 'create-card':
    case 'create-list':
      return ['create'];
    case 'move-card':
      return ['place'];
    case 'resolve-card':
      return ['resolved'];
    case 'update-card':
      return (['title', 'description', 'priority', 'tags', 'assignees'] as const).filter(
        (field) => payload[field] !== undefined,
      );
    case 'comment-created':
      return [`comment:${payload.clientOp}`];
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

// ── the queue's plain sentences (#256) ──────────────────────────────────────
// boardQueueSentence moved to lib/board-queue-sentence.ts (#267: this
// file is under the file-size guard).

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
      : payload.kind === 'create-list'
        ? // The list create's ACK carries no id (mcp_create_list answers
          // ok-only), so the echo is the only place the durable id mints
          // for the engine's parked follow-ups.
          (durable: BoardSnapshot) => {
            const found = durable.lists.find((l) => l.client_op === payload.clientOp)?.id;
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

/** #257 (ADR-0025) — the server compares only these fields; the guard a
 *  record's `expected` is narrowed to before it rides a send. Tags and
 *  assignees have no expected-value comparison yet (the server op
 *  takes none) — their captured values stay on the record for the
 *  day they do. */
export function expectedGuard(
  expected: unknown,
): { title?: string; description?: string; priority?: string | null } | undefined {
  if (!expected || typeof expected !== 'object') return undefined;
  const source = expected as Record<string, unknown>;
  const guard: { title?: string; description?: string; priority?: string | null } = {};
  if (typeof source.title === 'string') guard.title = source.title;
  if (typeof source.description === 'string') guard.description = source.description;
  if (source.priority === null || typeof source.priority === 'string') {
    guard.priority = source.priority as string | null;
  }
  return Object.keys(guard).length > 0 ? guard : undefined;
}

/** The rehydrate wrapper: a REPLAYED op may re-enter after its local
 *  apply already ran (the pre-reload apply survived in the loaded
 *  session, or the durable snapshot already carries the create). A
 *  create's re-apply would push a SECOND temp row — skip when the row
 *  is already there; a comment's re-apply would double-bump the card's
 *  count — skip when the count already carries it; every other kind's
 *  apply is an idempotent set. */
function replaySpec(
  payload: BoardOpPayload,
  view: () => BoardSnapshot,
  send: () => Promise<unknown>,
): OpSpec<BoardSnapshot> {
  const spec = cardOpSpec(payload, view, send);
  // #267 rule 3 — a replayed op is a queued change by definition: a
  // later refusal is the queue panel's alone, so the engine retires
  // the op quietly (no toast, no tray — the revert still runs).
  spec.requeuedSend = () => true;
  if (payload.kind === 'create-card' || payload.kind === 'create-list') {
    const rows = payload.kind === 'create-card' ? 'cards' : 'lists';
    return {
      ...spec,
      apply: (draft) => {
        if (draft[rows].some((row: { id: string }) => row.id === payload.tempId)) return;
        applyBoardOp(draft, payload, new Date().toISOString());
      },
    };
  }
  if (payload.kind === 'comment-created') {
    return {
      ...spec,
      apply: (draft) => {
        if (echoBoardOp(draft, payload)) return;
        applyBoardOp(draft, payload, new Date().toISOString());
      },
    };
  }
  return spec;
}

export function createBoardOutbox(options: {
  engine: Engine<BoardSnapshot>;
  view: () => BoardSnapshot;
  boardId: () => string;
  userId: () => string | null | undefined;
  sends: CardSends;
  /** Test seam: the Web Lock manager (production: navigator.locks). */
  locks?: LockManagerLike;
  /** #256 — resolve a just-created list's durable id from the server
   *  (a fresh snapshot) when the ACK beat the echo; injected so this
   *  module carries no server-client import. */
  resolveListId?: (boardId: string, clientOp: string) => Promise<string>;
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
  // Op ids whose send has failed for transport at least once.
  const waited = new Set<string>();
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
  // Every record this controller authored or adopted and has not yet
  // settled (#256): the live-author claims, released wholesale at
  // dispose so the app drainer can take over when the route dies.
  const claims = new Set<string>();
  const claim = (opId: string) => {
    claims.add(opId);
    claimAuthor(opId);
  };
  const unclaim = (opId: string) => {
    claims.delete(opId);
    releaseAuthor(opId);
  };

  /** The park rule, shared by the fresh and replayed paths: only a
   *  durably-queued op parks, and parking hands the op back to the
   *  drain as its candidate again once connectivity returns. */
  const parkIfQueued = (opId: string) => (error: unknown) => {
    if (!records.has(opId) || !isTransportError(error)) return false;
    heldHere.add(opId);
    waited.add(opId);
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
   *  (#145) is not a failure at all.
   * #256: a create's ACK resolves its minted id into the follower
   *  records still queued behind it, and a server refusal marks the
   *  RECORD failed/conflict with the plain reason (the queue panel's
   *  view; the failures tray keeps owning the engine-side retry). */
  const trackSend =
    (
      opId: string,
      payload: BoardOpPayload,
      send: () => Promise<unknown>,
      willRetry?: (error: unknown) => boolean,
      /** #267 — has this change already waited in the queue when this
       *  send fails? (A park, or a replayed record.) */
      requeued?: RequeuedSend,
    ) =>
    async (...args: unknown[]) => {
      markSending(opId);
      try {
        const ack = await (send as (...a: unknown[]) => Promise<unknown>)(...args);
        const userId = currentUser;
        if (userId && records.delete(opId)) {
          // The write landed: a failing cleanup must not fail the op. A
          // leftover record is dropped or deduplicated on the next boot.
          await outboxRemoveAsync(userId, opId).catch(() => {});
          // The temp-id resolution into later records (#256): the ACK
          // minted the durable id — write it into every queued follower
          // that still references the temp one. A create-list's ACK is
          // ok-only, so its id comes off the (echo'd) view, or a fresh
          // snapshot when the echo has not landed yet.
          if (payload.kind === 'create-card' && typeof ack === 'string') {
            await resolveTempIntoFollowers(userId, options.boardId(), payload.tempId, ack).catch(
              () => {},
            );
          } else if (payload.kind === 'create-list') {
            const boardId = options.boardId();
            // The list create's ACK is ok-only, so the durable id comes
            // off the (echo'd) view first, then a fresh snapshot when
            // the echo has not landed yet — through the injected
            // resolver, so this module stays importable without the
            // server client (the unit harness runs with none).
            const found =
              view().lists.find((l) => l.client_op === payload.clientOp)?.id ??
              (options.resolveListId
                ? await options.resolveListId(boardId, payload.clientOp).catch(() => null)
                : undefined);
            if (found) {
              await resolveTempIntoFollowers(userId, boardId, payload.tempId, found).catch(
                () => {},
              );
            }
          }
        }
        notifySettled(opId, 'ack');
        unclaim(opId);
        unmarkSending(opId);
        return ack;
      } catch (error) {
        unmarkSending(opId);
        // The park candidate: a durably-queued op hit a TRANSPORT
        // failure — the engine parks it (parkOnTransport runs the same
        // predicate), so the queue holds it and peers keep the
        // prediction. Everything else is a true failure (a server
        // rejection, or an unpersistable kind's transport loss): the op
        // fails, and the author's peers must drop the prediction.
        const park = records.has(opId) && isTransportError(error);
        notifySettled(opId, park ? 'park' : 'fail');
        if (park) {
          // The mark goes with the park: the record is adoptable (every
          // drain lists fresh under the shared lock; only an in-flight
          // dispatch needs the protection). Only a marked record is
          // written — an unconditional write would notify on every park
          // and re-kick the drain into a hot park loop.
          const who = currentUser;
          if (who && records.get(opId)?.sendingAt !== undefined) {
            void outboxUpdate(who, opId, { sendingAt: undefined }).catch(() => {});
          }
          // The connectivity flip is the main wake-up, but a flaky hop
          // can park a send while the tracker still says online — re-arm
          // the drain so the queue cannot wedge between verdicts.
          setTimeout(() => {
            if (!disposed) kick();
          }, PARK_RETRY_MS);
        } else {
          // The server said no (#256): the record stays with the plain
          // reason — never silently dropped, never retried forever. A
          // SESSION refusal (auth) is the exception (#251): the server
          // refused the user, not the change — the record stays
          // waiting, and the sign-in round trip re-sends it.
          // #267 — one place per failure: which surface owns this
          // refusal decides the record's fate. A queued re-send's
          // refusal is the queue panel's (the record keeps the
          // reason); a fresh online action's refusal is the toast's
          // alone — the record is DELETED, so nothing enters the
          // queue (the red chip never appears for it).
          const userId = currentUser;
          if (userId && records.has(opId) && !isAuthRefusal(error)) {
            if (refusalKeptByQueue(error, requeued?.() ?? false)) {
              const state = errorCodeOf(error) === 'CONFLICT' ? 'conflict' : 'failed';
              // The in-memory record carries the refusal too: the op is
              // about to retire quietly, and the reconcile keeps a
              // record only while it still shows one (#267 rule 3).
              const kept = records.get(opId);
              if (kept) records.set(opId, { ...kept, state, reason: refusalReason(error) });
              await outboxUpdate(userId, opId, { state, reason: refusalReason(error) }).catch(
                () => {},
              );
            } else {
              records.delete(opId);
              await outboxRemoveAsync(userId, opId).catch(() => {});
            }
          }
          // A refused op never re-sends from the queue until retried:
          // release the claim (its held dependents are held by state,
          // not by ownership). #267 rule 1 — a deleted record has no
          // queue left at all; its claim goes the same way.
          unclaim(opId);
          if (!willRetry?.(error)) {
            options.failRelay?.(opId);
          }
        }
        throw error;
      }
    };

  /** What the server still holds, as far as the user knows. A change on
   *  top of one that has not left yet (offline: move, then move again)
   *  was seen against the optimistic value, which the server never had;
   *  the earlier record holds the real one. */
  function seenByServer(payload: BoardOpPayload, expected: unknown): unknown {
    if (!expected || typeof expected !== 'object' || !('cardId' in payload)) return expected;
    const merged = { ...(expected as Record<string, unknown>) };
    for (const prior of records.values()) {
      const before = prior.expected as Record<string, unknown> | undefined;
      const target = (prior.payload as { cardId?: string }).cardId;
      if (!before || prior.kind !== payload.kind || target !== payload.cardId) continue;
      if (isSending(prior.id)) continue;
      for (const field of Object.keys(merged)) {
        if (field in before) merged[field] = before[field];
      }
    }
    return merged;
  }

  // ── enqueue (fresh ops) ──────────────────────────────────────────────
  function persistFresh(opId: string, payload: BoardOpPayload, seenNow?: unknown): void {
    const userId = currentUser;
    if (!userId) return;
    const expected = seenByServer(payload, seenNow);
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
      // The plain sentence, computed at enqueue while the view still
      // holds the old values (#256): a rename names both halves.
      summary: boardQueueSentence(payload, view()),
      // What the user saw when they acted (#256): a move's previous
      // list, an update's previous field values. #257's server-side
      // conflict check consumes it; retryQueued(…, { applyAnyway })
      // drops it.
      ...(expected !== undefined ? { expected } : {}),
      // The single-sender kinds carry the transient sending mark: their
      // dispatch is about to leave WITHOUT a lock, and a concurrent
      // adoption elsewhere (another tab) would send them again. The
      // ACK deletes the record; a park clears the mark.
      ...(SINGLE_SENDER_KINDS.has(payload.kind) ? { sendingAt: Date.now() } : {}),
    };
    // Synchronous: the send fires right after this, and a transport
    // failure must already see the record to park instead of failing.
    records.set(opId, record);
    claim(opId);
    // A write that cannot be stored is treated like a full queue.
    const stored = outboxEnqueue(record).catch(() => false);
    void stored.then(async (ok) => {
      if (!ok) {
        // The cap (ADR-0022): no record → the op keeps today's
        // fail-and-revert semantics instead of parking unpersisted.
        records.delete(opId);
        heldHere.delete(opId);
        unclaim(opId);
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
      // Queue-kind routing (#256): only board-registry kinds belong to
      // this engine — a chat panel's record on this board ('board-
      // chat-message') is the chat surface's or the app drainer's,
      // never this engine's (it would rebuild the wrong send).
      if (!PERSISTED_KINDS.has(record.kind) || wasCancelled(record.id)) continue;
      records.set(record.id, record);
      const payload = record.payload as BoardOpPayload;
      if (typeof payload?.kind !== 'string' || payload.kind !== record.kind) continue;
      // A refused record never replays into the engine — the queue's
      // retry/cancel owns it now (#256).
      if (record.state) continue;
      // A live author in this process owns the write (the drawer's
      // comment engine, the chat's): its own send will park or land.
      if (hasLiveAuthor(record.id)) continue;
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
      // A record whose author's dispatch is on the wire in
      // another tab (a fresh sending mark): let its ACK land first —
      // the drain's re-arm adopts once the mark clears or ages out.
      if (markedSending(record)) continue;
      const send = sendFor(record, sends, view, options.boardId);
      if (!send) continue;
      const spec = replaySpec(
        payload,
        view,
        // #267 — a replayed record already waited in the queue: a
        // later refusal is the queue panel's alone (rule 3).
        trackSend(record.id, payload, send, engineHolds(payload), () => true),
      );
      spec.parkOnTransport = parkIfQueued(record.id);
      engine.replay(spec, record.id);
      heldHere.add(record.id);
      claim(record.id);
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
      // #256 — the open-surface registry: this board's engine owns the
      // pending paint and the sends for its queued kinds; the app
      // drainer leaves them here while the route lives.
      registerOpenBoard(boardId);
      void rehydrate();
    },
  );

  // ── the drain: one drainer per user, in queue order ─────────────────
  let draining = false;
  let drainAgain = false;
  const LOCK_KEY = () => outboxLockKey(currentUser ?? '');

  async function drainPass() {
    const userId = currentUser;
    if (!userId) return;
    // Offline (the tracker's fused verdict): nothing to send, and a
    // fetch attempt from here would only burn the attempts budget.
    if (connectivity() === 'offline') return;
    const queued = await outboxList(userId, options.boardId());
    let rearm = false;
    for (const record of queued) {
      if (disposed) return;
      // Queue-kind routing (#256): the board engine sends only its own
      // kinds — a chat record on this board is another surface's.
      if (!PERSISTED_KINDS.has(record.kind) || wasCancelled(record.id)) continue;
      records.set(record.id, record);
      const payload = record.payload as BoardOpPayload;
      if (typeof payload?.kind !== 'string' || payload.kind !== record.kind) continue;
      // A refused record waits for the queue's retry/cancel (#256) —
      // #267: its op retired quietly, so the queue panel is the one
      // place it still shows.
      if (record.state) continue;
      let op = engine.ops().find((entry) => entry.id === record.id && !entry.remote);
      if (op?.status === 'failed') {
        if (!takeRetry(record.id)) continue; // the failures tray owns it
        // Retried from the queue panel: rebuild from the record, which
        // may no longer carry the expected values ("apply anyway").
        // Unseen first, so the reconcile keeps the record.
        seen.delete(record.id);
        engine.dismiss(record.id);
        op = undefined;
      }
      if (op && !heldHere.has(record.id)) continue; // sending now, or awaiting its echo
      if (!op) {
        // A live author in this process owns the write — never take a
        // record over from the surface that is sending it.
        if (hasLiveAuthor(record.id)) continue;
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
        // A record whose author's dispatch is on the wire in another
        // tab: let its ACK land first, then this pass re-arms.
        if (markedSending(record)) {
          rearm = true;
          continue;
        }
        const send = sendFor(record, sends, view, options.boardId);
        if (!send) continue;
        const spec = replaySpec(
          payload,
          view,
          // #267 — an adopted record already waited in the queue: a
          // later refusal is the queue panel's alone (rule 3).
          trackSend(record.id, payload, send, engineHolds(payload), () => true),
        );
        spec.parkOnTransport = parkIfQueued(record.id);
        engine.replay(spec, record.id);
        heldHere.add(record.id);
        claim(record.id);
        // The resume below reads the engine's op list, and a store write
        // is not readable until it flushes: without this the op entered
        // just now is not found, is never sent and never tried again.
        flush();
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
    if (rearm && !disposed) {
      setTimeout(() => {
        if (!disposed) kick();
      }, SENDING_TTL_MS);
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
          // #267 rule 3 — a refused record is the queue panel's now:
          // its op retired quietly (never marked failed), so this is
          // the one place it still exists. Keep it for the panel's
          // retry/discard; only a queue-side retry clears the state.
          if (records.get(id)?.state) continue;
          records.delete(id);
          // The op retired everywhere it lived (ACK, echo, dismissal,
          // supersede): the record and this controller's claim go too.
          unclaim(id);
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

  // #256 — the queue-wide wake-ups: a retry/cancel from the public API
  // re-arms this board's pass. Enqueues deliberately do NOT kick: a
  // pass re-sends the first parked record (park stops the pass), so an
  // enqueue-fired kick would re-send on every author — the author's
  // own dispatch already parks, and its settle owns the record.
  const stopPoke = registerQueuePoke(kick);

  // Cancelled from the queue panel: drop the ops quietly, including the
  // card's comment count a drawer's queued comment bumped here.
  const onCancel = (cancelled: OutboxRecord[]) => {
    for (const { id, payload } of cancelled) {
      engine.cancel(id);
      // Peers were shown the prediction under this id.
      if (records.has(id)) options.failRelay?.(id);
      const relay = (payload as { relayOpId?: string } | null)?.relayOpId;
      if (relay) {
        engine.cancel(relay);
        options.failRelay?.(relay);
      }
      records.delete(id);
      heldHere.delete(id);
      if (claims.has(id)) unclaim(id);
      notifySettled(id, 'fail');
    }
  };
  const stopCancel = isServer ? () => {} : registerQueueCancel(onCancel);

  onCleanup(() => {
    disposed = true;
    stopListening();
    stopFocusWake();
    stopPoke();
    stopCancel();
    // The route died: this board is no longer open, and every record
    // this controller still holds is the app drainer's to send now.
    releaseOpenBoard(options.boardId());
    for (const id of [...claims]) {
      claims.delete(id);
      releaseAuthor(id);
    }
  });

  return {
    spec: (payload, send, opId, expected) => {
      const spec = cardOpSpec(payload, view);
      // #267 — a fresh op's first send is the author's action; after a
      // park, the drain's re-send is a queued change. Both the record's
      // fate and the engine's surface ask this at failure time.
      const requeued: RequeuedSend = () => waited.has(opId);
      spec.requeuedSend = requeued;
      // Every kind's send carries the settle tracking (the drain only
      // awaits records, so non-card settles are write-only) and the
      // fail relay; only durably-queued kinds park.
      // A send that waited out a dropped connection goes again from its
      // record, which carries what the user saw: the server then refuses
      // to overwrite a teammate's change made meanwhile (#257).
      const live = send as (...args: unknown[]) => Promise<unknown>;
      const fromRecord = async (...args: unknown[]) => {
        const queued = currentUser ? await outboxList(currentUser, options.boardId()) : [];
        const record = queued.find((entry) => entry.id === opId);
        const guarded =
          record?.expected !== undefined
            ? sendFor(record, sends, view, options.boardId)
            : undefined;
        return guarded ? guarded() : live(...args);
      };
      spec.send = trackSend(
        opId,
        payload,
        (...args: unknown[]) => (waited.has(opId) ? fromRecord(...args) : live(...args)),
        engineHolds(payload),
        requeued,
      );
      if (PERSISTED_KINDS.has(payload.kind)) {
        persistFresh(opId, payload, expected);
        // Park only what is durably queued; the same call tells the
        // drain this op is its candidate again once connectivity returns.
        spec.parkOnTransport = parkIfQueued(opId);
      }
      return spec;
    },
    kick,
  };
}
