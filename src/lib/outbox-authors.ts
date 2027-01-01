// The offline queue's shared plumbing (#256): the pieces every queueing
// surface needs, kept out of board-outbox.ts so the app-wide drainer,
// the panels (chat, card-drawer comments, the dashboard) and the board
// route's controller do not import each other.
//
//   * the ONE Web Lock per signed-in user — every drain pass (the open
//     board's, the app drainer's, a panel's held-op sweep) runs inside
//     it, so at most one sender works the queue per browser at any
//     moment. That, plus "delete the record before the lock releases"
//     and "list the queue fresh inside the pass", is the exactly-once
//     guarantee: a record ACKed by one pass is gone before any other
//     pass can list it, and a pass never sends what a concurrent pass
//     already sent.
//   * the live-author registry — an op id currently held by an
//     authoring surface in THIS process (the card drawer's comment
//     engine, the board chat's, the dashboard's boards engine). Drains
//     skip those records: their write is owned here, alive, and will
//     park or land on its own. When the surface dies it releases the
//     claim (dispose) and the next pass takes over. A claim is held
//     THROUGH a park: the parked op's resume belongs to its author
//     while the author lives.
//   * the open-surface registry — which board routes and the dashboard
//     are open in this process, so the app drainer leaves their
//     records to their owners.
//   * trackAuthorSend — the ACK/park/refusal wrapper every authoring
//     surface wraps its send in: ACK deletes the durable record
//     (awaited, before the lock can release), a transport failure
//     rejects with the park sentinel, a server refusal marks the
//     RECORD failed/conflict with the plain reason and rethrows.
//   * resolveTempIntoFollowers — when a create lands, its minted durable
//     id is written INTO the follower records that reference the temp
//     id, so ANY later drain (this pass, a future one, engine-backed
//     or direct) sends a real id without re-deriving anything.
//   * createQueueSurface — the small outbox the non-board surfaces
//     (chat, drawer comments, the dashboard) share: enqueue + claim at
//     author time, replay + pending paint on mount, a held drain under
//     the shared lock.
import { isServer } from '@solidjs/web';
import { flush } from 'solid-js';

import type { Engine, OpSpec } from './sync';
import { isAuthRequired } from './auth-required';
import { errorCodeOf } from './errors/catalogue';
import { isTransportFailure } from './errors/network';
import { connectivity, onConnectivityChange } from './offline-state';
import { refusalKeptByQueue, type RequeuedSend } from './refusal-surface';
import {
  outboxEnqueue,
  outboxListAll,
  outboxRemoveAsync,
  outboxUpdate,
  type OutboxRecord,
} from './outbox-store';

/** The Web Locks API surface the drains use (navigator.locks in
 *  production; a test double in vitest). */
export interface LockManagerLike {
  request(
    name: string,
    options: { mode: 'exclusive' | 'shared' },
    callback: () => Promise<void>,
  ): Promise<void>;
}

function locks(): LockManagerLike | undefined {
  return (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
}

/** ONE drainer per browser per user (ADR-0023's Web Lock, generalized
 *  from per-board to the whole queue by #256): the board route's drain,
 *  the app drainer and every panel drain contend on the same name. */
export function outboxLockKey(userId: string): string {
  return `orbit-outbox:${userId}`;
}

/** Run one drain pass under the user's queue lock. The lock serializes
 *  every sender in this browser — the whole exactly-once story rests
 *  on it — so a pass must never run long-blocking work outside `run`. */
export async function withOutboxLock(userId: string, run: () => Promise<void>): Promise<void> {
  const manager = isServer ? undefined : locks();
  if (!manager) {
    await run();
    return;
  }
  await manager.request(outboxLockKey(userId), { mode: 'exclusive' }, run);
}

/** A transport-level failure — the request never reached a real server
 *  answer. A catalogue raise (errorCodeOf) is the server SAYING no:
 *  those fail the op with an actionable message and never park
 *  (ADR-0022's conflict policy). A verdict below "online" parks
 *  anything else; the tracker (offline-state.ts, #147) already fused
 *  the browser's claim, the socket and the heartbeat, so lie-fi is
 *  caught here too. The shape half is the shared classifier
 *  (lib/errors/network.ts, isTransportFailure) — one needle list across
 *  the retry policy, this drain and every user-facing surface. */
export function isTransportError(error: unknown): boolean {
  if (errorCodeOf(error)) return false;
  if (connectivity() !== 'online') return true;
  return isTransportFailure(error);
}

/** The park sentinel: trackAuthorSend's transport branch. */
export class QueuedTransportError extends Error {
  constructor() {
    super('Queued for later delivery');
  }
}

/** The park rule for a queued surface op: the sentinel itself, or any
 *  live transport failure (the sentinel carries no shape — a bare
 *  Error — so the shape classifier alone would miss it). */
export function parksQueued(error: unknown): boolean {
  return error instanceof QueuedTransportError || isTransportError(error);
}

/** A refusal's plain reason — the catalogue message when the server
 *  raised one (already user-facing copy), else a generic sentence. */
export function refusalReason(error: unknown, fallback = 'The server refused that change'): string {
  const message = (error as { message?: string } | null)?.message;
  return message && message !== 'Queued for later delivery' ? message : fallback;
}

/** A SESSION refusal, not a change refusal (#251 vs #256): the server
 *  refused the USER, not the write — the record stays waiting (never
 *  marked failed) so the sign-in round trip re-sends it. The NAME matches
 *  in-process raises; over the RPC wire the error is reconstructed as a
 *  plain object, so the safe-marked MESSAGE is the documented signal
 *  (auth-required.ts) and must carry the verdict too. */
export function isAuthRefusal(error: unknown): boolean {
  if ((error as { name?: string } | null)?.name === 'AuthRequiredError') return true;
  return isAuthRequired(error);
}

// ── the queue kind vocabulary (#256) ───────────────────────────────────────
// Which records exist, and which surface owns their send:
//   * BOARD_QUEUE_KINDS — the board registry's op kinds the queue makes
//     durable. While the board's route is open, its engine paints them
//     pending and its drain sends them; closed, the app drainer does.
//   * 'board-chat-message' — a chat panel post. The chat engines' kind
//     vocabulary is not the board registry's ('comment-created' with the
//     BOARD id as cardId, sent through postBoardMessage), so the RECORD
//     carries this queue-only kind to keep every rebuilder honest: the
//     board engine must never adopt one (it would rebuild the wrong
//     send), and the public API names it plainly.
//   * WORKSPACE_QUEUE_KINDS — the dashboard's board create/delete,
//     owned by the boards surface while it is open (else the app
//     drainer).
// 'delete-card' is deliberately absent: it is a kept RELAY kind (0059
// made cards undeletable — resolve instead) with no write path, so
// nothing ever mints one to queue. Access, role, invite, member, team
// and connection ops are absent BY POLICY (ADR-0022): they mutate
// security state and must fail loudly offline, never replay.

/** Board registry kinds the queue persists (every authorable board
 *  write). A drawer-comment record carries 'comment-created' and is
 *  adoptable by the open board's engine (stats paint + the write); a
 *  chat post never does. */
export const BOARD_QUEUE_KINDS: ReadonlySet<string> = new Set([
  'create-card',
  'update-card',
  'move-card',
  'resolve-card',
  'comment-created',
  'create-list',
  'update-list',
  'delete-list',
  'update-board',
]);

/** The board chat's queue kind (panel-authored posts). */
export const CHAT_QUEUE_KIND = 'board-chat-message';
/** The same for a direct message or channel; the record's board is that one. */
export const TALK_QUEUE_KIND = 'conversation-message';

/** The dashboard's queue kinds (workspace board create/delete). */
export const WORKSPACE_QUEUE_KINDS: ReadonlySet<string> = new Set([
  'board-created',
  'board-deleted',
]);

/** The kinds kept to ONE sender at a time: their records carry the
 *  transient sendingAt mark while the author's dispatch is on the wire,
 *  and adoption skips a fresh mark. */
export const SINGLE_SENDER_KINDS: ReadonlySet<string> = new Set([
  'comment-created',
  'create-list',
  'delete-list',
  CHAT_QUEUE_KIND,
  TALK_QUEUE_KIND,
  'board-created',
  'board-deleted',
]);

/** The kinds a second send can still get wrong after the first one
 *  landed: a board delete answers NOT_FOUND the second time. Every other
 *  create answers a replay with the row it already made (the client_op
 *  unique indexes, 0071/0107/0114), and a list delete says already gone. */
export const REPEAT_UNSAFE_KINDS: ReadonlySet<string> = new Set(['board-deleted']);

/** How long a sendingAt mark protects its record from adoption: a live
 *  in-flight send ACKs (record deleted) or parks (mark cleared) well
 *  inside this; a tab killed mid-send leaves the mark to age out, and
 *  the drain's re-arm adopts the record once it does. */
export const SENDING_TTL_MS = 15_000;

/** True while a record's author dispatch is protected from adoption
 *  (the mark is fresh). Parked, refused, ACKed and crashed-author
 *  records all age out of this. */
export function markedSending(record: OutboxRecord): boolean {
  return typeof record.sendingAt === 'number' && Date.now() - record.sendingAt < SENDING_TTL_MS;
}

// ── the live-author registry ────────────────────────────────────────────────
// Op ids an authoring surface in THIS process holds right now. A drain
// never takes a record over while its author is live — the author's
// own send will park or land, and its ACK deletes the record. The
// claim survives a PARK (the author's drain owns the resume) and dies
// with the surface (dispose releases), at ACK, or on a refusal.

const liveAuthors = new Set<string>();

/** Claim a freshly authored (or adopted) queued op. */
export function claimAuthor(opId: string): void {
  liveAuthors.add(opId);
}

/** Release the claim — the op ACKed, was refused, or its surface died.
 *  The next drain pass may take the record over. */
export function releaseAuthor(opId: string): void {
  liveAuthors.delete(opId);
}

/** True while the op's write is owned by a live surface here. */
export function hasLiveAuthor(opId: string): boolean {
  return liveAuthors.has(opId);
}

// ── the open-surface registry ────────────────────────────────────────────────

/** Boards whose route is open in this process (board-outbox.ts
 *  registers): their engine owns the pending paint and the drain for
 *  BOARD_QUEUE_KINDS records on that board. */
const openBoards = new Set<string>();
/** The dashboard surface (the boards engine — index.tsx registers). */
let boardsSurfaceOpen = false;

export function registerOpenBoard(boardId: string): void {
  openBoards.add(boardId);
}
export function releaseOpenBoard(boardId: string): void {
  openBoards.delete(boardId);
}
export function isBoardOpen(boardId: string): boolean {
  return openBoards.has(boardId);
}

export function registerBoardsSurface(): void {
  boardsSurfaceOpen = true;
}
export function releaseBoardsSurface(): void {
  boardsSurfaceOpen = false;
}
export function isBoardsSurfaceOpen(): boolean {
  return boardsSurfaceOpen;
}

/** Does a record's send belong to a live surface in this process? The
 *  app drainer asks before every direct send: taking a record over
 *  under a live owner sends it twice, and the owner's screen never
 *  hears the answer. */
export function recordOwnedHere(record: OutboxRecord): boolean {
  if (hasLiveAuthor(record.id)) return true;
  if (isBoardsSurfaceOpen() && WORKSPACE_QUEUE_KINDS.has(record.kind)) return true;
  // The open board's engine handles every board-registry kind on its
  // board — including adopted drawer comments. Chat records are the
  // exception: only a live chat author (checked above) owns those.
  if (isBoardOpen(record.boardId) && BOARD_QUEUE_KINDS.has(record.kind)) return true;
  return false;
}

// ── in-flight visibility (the public queue API's 'sending' state) ──────────

const sendingIds = new Set<string>();
const sendingListeners = new Set<() => void>();

export function markSending(opId: string): void {
  sendingIds.add(opId);
  notifySending();
}
export function unmarkSending(opId: string): void {
  // A no-op unmark (a nested wrapper's finally on an already-cleared
  // id) is no change: no refresh.
  if (!sendingIds.delete(opId)) return;
  notifySending();
}
function notifySending(): void {
  for (const listener of sendingListeners) listener();
}

/** Subscribe to in-flight visibility flips — a dispatch's start and
 *  settle (#270). The public queue's snapshot derives 'sending' live
 *  from this set, but its refresh is otherwise poked by store changes
 *  only: a send that parks makes no store change for the unmarked
 *  kinds, so without this poke the row froze at 'sending' and the
 *  queue panel's Cancel never reappeared. */
export function onSendingChange(listener: () => void): () => void {
  sendingListeners.add(listener);
  return () => sendingListeners.delete(listener);
}
export function isSending(opId: string): boolean {
  return sendingIds.has(opId);
}

// ── cancels from the public queue ──────────────────────────────────────────
// Every surface with an engine hears about every cancel and drops the ops
// it holds for those records, in whatever state they are in: parked,
// waiting behind a create, backing off, or already refused.

const cancelListeners = new Set<(records: OutboxRecord[]) => void>();
/** Record ids are never reused, so a drain that listed the queue before
 *  the cancel can still tell not to bring one back. */
const cancelledIds = new Set<string>();

export function registerQueueCancel(listener: (records: OutboxRecord[]) => void): () => void {
  cancelListeners.add(listener);
  return () => cancelListeners.delete(listener);
}

export function wasCancelled(opId: string): boolean {
  return cancelledIds.has(opId);
}

export function announceCancel(records: OutboxRecord[]): void {
  for (const record of records) {
    cancelledIds.add(record.id);
    liveAuthors.delete(record.id);
    sendingIds.delete(record.id);
  }
  for (const listener of cancelListeners) listener(records);
}

// ── retry pokes (retryQueued from the public queue) ─────────────────────────
// A cleared record must drain NOW, not on the next connectivity flip:
// every drain-holding surface registers its kick here.

const pokes = new Set<() => void>();

export function registerQueuePoke(poke: () => void): () => void {
  pokes.add(poke);
  return () => pokes.delete(poke);
}

/** Wake every drain in this process (retry, cancel: the pass re-lists
 *  fresh under the lock, so a no-op for surfaces with nothing to do). */
export function pokeQueues(): void {
  for (const poke of pokes) poke();
}

// ── retries asked for by the user ───────────────────────────────────────────
// A surface that is still showing a refused op must re-send it when the
// queue panel says so; otherwise it leaves failed ops to the tray.
const retryRequests = new Set<string>();

export function requestRetry(opId: string): void {
  retryRequests.add(opId);
}

/** True once for each asked-for retry. */
export function takeRetry(opId: string): boolean {
  return retryRequests.delete(opId);
}

// ── the author-send wrapper ─────────────────────────────────────────────────
// Every authoring surface's send goes through this: the settle contract
// the drains rely on.
//   ACK       → the durable record is deleted DURABLY (awaited) and the
//               claim released, before the wrapper resolves;
//   transport → reject with the park sentinel (the caller's engine
//               parks; the claim is KEPT — the author's drain owns the
//               resume while the author lives);
//   refusal   → the record is marked failed/conflict with the plain
//               reason and the error rethrown (the caller's engine
//               fails/surfaces it); the claim is released — a refused
//               record never re-sends until retried from the queue.
export function trackAuthorSend(options: {
  userId: () => string | null | undefined;
  opId: string;
  send: () => Promise<unknown>;
  /** Called with the minted durable id when this create's ACK carries
   *  it, so followers can be resolved (a failing rewrite never fails
   *  the op). */
  onMinted?: (durableId: string) => Promise<void>;
  /** True when the record carried a sendingAt mark (the park branch
   *  clears it — only then; see the comment there). */
  hadSendingMark?: () => boolean;
  /** #267 — has this change already waited in the queue when this
   *  send fails? (A park, or a replayed record.) */
  requeued?: RequeuedSend;
}): () => Promise<unknown> {
  const { userId, opId, send, onMinted } = options;
  return async () => {
    markSending(opId);
    try {
      const ack = await send();
      const who = userId();
      if (who) {
        await outboxRemoveAsync(who, opId).catch(() => {});
        const minted = typeof ack === 'string' ? ack : (ack as { id?: string } | null)?.id;
        if (minted && onMinted) await onMinted(minted).catch(() => {});
      }
      releaseAuthor(opId);
      unmarkSending(opId);
      return ack;
    } catch (error) {
      unmarkSending(opId);
      if (parksQueued(error)) {
        // The claim stays: the author's surface owns this resume. The
        // sending mark goes too — a parked record is adoptable (every
        // drain lists fresh under the shared lock; only an in-flight
        // dispatch needs the protection). The caller supplies
        // `hadSendingMark` so the clear only fires when a mark existed:
        // an unconditional write would notify every drain on each park
        // and re-kick them into a hot park loop.
        if (options.hadSendingMark?.()) {
          const who = userId();
          if (who) await outboxUpdate(who, opId, { sendingAt: undefined }).catch(() => {});
        }
        throw new QueuedTransportError();
      }
      // A server refusal: the op fails on its surface; the record
      // stays with the plain reason (never silently dropped, never
      // retried forever — the queue's retry/cancel owns it now).
      // A SESSION refusal is the exception (#251) — the same one the
      // board outbox and the app drainer already make: the server
      // refused the user, not the change, so the record stays
      // WAITING (no state mark) and the sign-in round trip re-sends
      // it. Without this the dashboard's kept create/delete would be
      // marked failed and lost exactly when the tray promises they
      // will save.
      if (isAuthRefusal(error)) {
        releaseAuthor(opId);
        throw error;
      }
      const who = userId();
      if (who) {
        // #267 — one place per failure: a fresh online action's
        // refusal is the author's screen's alone (the record is
        // deleted, nothing enters the queue); a queued re-send's
        // refusal is the queue panel's (the record keeps the reason).
        if (refusalKeptByQueue(error, options.requeued?.() ?? false)) {
          const state = errorCodeOf(error) === 'CONFLICT' ? 'conflict' : 'failed';
          await outboxUpdate(who, opId, { state, reason: refusalReason(error) }).catch(() => {});
        } else {
          await outboxRemoveAsync(who, opId).catch(() => {});
        }
      }
      releaseAuthor(opId);
      throw error;
    }
  };
}

// ── temp-id resolution into later records ───────────────────────────────────
// Which payload fields may carry a minted temp id. A follower record
// is rewritten by substitution: every field equal to the temp id
// becomes the durable id, and a satisfied awaits field is dropped (its
// create landed). `boardId` is included for the dashboard's
// delete-behind-create (#256): a delete queued under a board's temp id
// sends the durable id once the create lands.
const TEMP_ID_FIELDS = ['cardId', 'listId', 'boardId', 'commentId', 'messageId'] as const;

/** Rewrite the follower records that reference `tempId` so they carry
 *  `durableId` instead — the "temp-id resolution into later ops" of the
 *  queue, persisted so ANY later drain (this pass, a future one, an
 *  engine replay after a reload) sends real ids. */
export async function resolveTempIntoFollowers(
  userId: string,
  boardId: string,
  tempId: string,
  durableId: string,
): Promise<void> {
  const mine = await outboxListAll(userId);
  for (const follower of mine) {
    if (follower.boardId !== boardId) continue;
    const payload = follower.payload as Record<string, unknown> | null;
    if (!payload || typeof payload !== 'object') continue;
    let touched = false;
    const next: Record<string, unknown> = { ...payload };
    for (const field of TEMP_ID_FIELDS) {
      if (next[field] === tempId) {
        next[field] = durableId;
        touched = true;
      }
    }
    for (const field of ['awaitsCard', 'awaitsList']) {
      if (next[field] === tempId) {
        delete next[field];
        touched = true;
      }
    }
    if (Array.isArray(next.awaits)) {
      const rest = (next.awaits as string[]).filter((id) => id !== tempId);
      if (rest.length !== (next.awaits as string[]).length) {
        if (rest.length === 0) delete next.awaits;
        else next.awaits = rest;
        touched = true;
      }
    }
    if (touched) await outboxUpdate(userId, follower.id, { payload: next }).catch(() => {});
  }
}

/** The temp ids a record's payload mints (the creates that resolve into
 *  later records). */
export function tempIdsMintedBy(record: OutboxRecord): string[] {
  const payload = record.payload as { tempId?: unknown; board?: { id?: unknown } } | null;
  const minted: string[] = [];
  if (payload && typeof payload.tempId === 'string') minted.push(payload.tempId);
  if (record.kind === 'board-created' && payload?.board && typeof payload.board.id === 'string') {
    minted.push(payload.board.id);
  }
  return minted;
}

/** The temp ids a record's send depends on (it can never go first). */
export function tempIdsAwaitedBy(record: OutboxRecord): string[] {
  const payload = record.payload as {
    awaitsCard?: unknown;
    awaitsList?: unknown;
    awaits?: unknown;
  } | null;
  if (!payload || typeof payload !== 'object') return [];
  const awaited: string[] = [];
  for (const field of ['awaitsCard', 'awaitsList'] as const) {
    if (typeof payload[field] === 'string') awaited.push(payload[field] as string);
  }
  if (Array.isArray(payload.awaits)) {
    for (const id of payload.awaits) if (typeof id === 'string') awaited.push(id);
  }
  return awaited;
}

/** The rows a record's create makes: its temp ids, and for a card the
 *  create stamp a comment uses to name it. */
export function rowsMintedBy(record: OutboxRecord): string[] {
  const stamp = (record.payload as { clientOp?: unknown } | null)?.clientOp;
  return record.kind === 'create-card' && typeof stamp === 'string'
    ? [...tempIdsMintedBy(record), stamp]
    : tempIdsMintedBy(record);
}

/** Every row a record's change is attached to. Wider than the ids a send
 *  waits for: a comment on a card still being created names it without
 *  awaiting it, and has nowhere to go if that create is cancelled. */
export function rowsReferencedBy(record: OutboxRecord): string[] {
  const payload = (record.payload ?? {}) as Record<string, unknown>;
  const named = [...TEMP_ID_FIELDS, 'cardClientOp']
    .map((field) => payload[field])
    .filter((id): id is string => typeof id === 'string');
  return [...tempIdsAwaitedBy(record), ...named, record.boardId];
}

// ── the shared panel outbox (#256) ───────────────────────────────────────────
// The small controller the NON-board surfaces share — the board chat,
// the card drawer's comments and the dashboard's boards engine. It is
// board-outbox.ts's shape at a fraction of the size, because the
// surfaces share one discipline:
//
//   author — enqueue the record BEFORE the dispatch (a crash after
//            this keeps the write), claim it, wrap the send
//            (trackAuthorSend), park on transport.
//   replay — on mount, every queued record this surface owns (and no
//            live author holds) re-enters the engine under its stored
//            id: painted pending, never dispatched. A grace window
//            keeps another tab's in-flight send from being stolen.
//   drain  — under the SHARED per-user lock (withOutboxLock): walk the
//            held ops in enqueue order, resume one at a time, await
//            each settle. Connectivity flips, focus/visibility and
//            queue changes wake it; a parked op re-arms it.
//   take over — when this surface dies (dispose), its claims release
//            and the app drainer owns the records.
export type QueueSurface<S> = {
  /** Author a queued op: persists the record, claims it, wraps the
   *  caller's send (ACK deletes the record, transport parks, refusal
   *  marks it) and returns the wrapper + park rule to attach to the
   *  mutate spec. The caller keeps the record id as the engine op id. */
  author: (
    record: OutboxRecord,
    send: () => Promise<unknown>,
  ) => { send: () => Promise<unknown>; parkOnTransport: (error: unknown) => boolean };
  /** Replay this surface's queued records into the engine (pending
   *  paint). The caller builds each op's spec from its payload. */
  rehydrate: (buildSpec: (record: OutboxRecord) => OpSpec<S> | null) => Promise<void>;
  /** Run a drain pass now (idempotent; coalesced). */
  kick: () => void;
  /** Release every claim and stop the drains (route/panel cleanup). */
  dispose: () => void;
};

export function createQueueSurface<S>(options: {
  engine: Engine<S>;
  userId: () => string | null | undefined;
  /** The queued records this surface paints and sends (kind + key). */
  owns: (record: OutboxRecord) => boolean;
}): QueueSurface<S> {
  // The queue is a browser concept: SSR never touches IndexedDB, and a
  // fire-and-forget rehydrate reading an async user id on the server
  // would reject unhandled and kill the request process. The callers
  // stay unconditional — this stub keeps their shape.
  if (isServer) {
    return {
      author: () => {
        throw new Error('The offline queue is browser-only');
      },
      rehydrate: async () => {},
      kick: () => {},
      dispose: () => {},
    };
  }
  const { engine, userId, owns } = options;
  // This surface's claims: every record it authored or adopted and has
  // not yet settled — released wholesale at dispose.
  const claimed = new Set<string>();
  // Held ids: ops this surface replayed or saw park (resume candidates).
  const held = new Set<string>();
  // #267 — ids whose send is a QUEUED re-send (replayed records, and
  // anything that parked once): their refusals are the queue panel's.
  const requeuedSends = new Set<string>();
  // The spec builder rehydrate was given — the drain's rebuild path
  // for a panel retry of a quietly-retired op (#267 rule 3).
  let builder: ((record: OutboxRecord) => OpSpec<S> | null) | null = null;
  // The settle signals the drain serializes on (mirrors
  // board-outbox's settles).
  const settles = new Map<string, 'ack' | 'park' | 'fail'>();
  const waiters = new Map<string, Set<() => void>>();
  const notifySettled = (id: string, outcome: 'ack' | 'park' | 'fail') => {
    settles.set(id, outcome);
    for (const waiter of waiters.get(id) ?? []) waiter();
    waiters.delete(id);
    if (outcome === 'ack' || outcome === 'fail') {
      claimed.delete(id);
      // #267 — settled for good: the record (gone or refused) no
      // longer has a re-send to stamp.
      requeuedSends.delete(id);
    }
  };
  const awaitSettled = (id: string) =>
    new Promise<void>((resolve) => {
      if (settles.has(id)) return resolve();
      const set = waiters.get(id) ?? new Set();
      set.add(resolve);
      waiters.set(id, set);
    });

  /** The park rule every spec this surface owns attaches. */
  const parked = (record: OutboxRecord) => (error: unknown) => {
    if (!parksQueued(error)) return false;
    held.add(record.id);
    // The resume is a queued re-send from here on (#267): a later
    // refusal is the queue panel's, not a fresh action's.
    requeuedSends.add(record.id);
    // The connectivity flip is the main wake-up, but a flaky hop can
    // park a send while the tracker still says online — re-arm every
    // drain until a pass sticks.
    setTimeout(() => {
      if (!disposed) pokeQueues();
    }, 10_000);
    return true;
  };

  /** Settle-tracked send: wraps the author/replay send so the drain can
   *  await it and the queue API can show 'sending'. */
  const tracked = (record: OutboxRecord, send: () => Promise<unknown>) => {
    const authorSend = trackAuthorSend({
      userId: () => userId() ?? null,
      opId: record.id,
      send,
      // The surface's kinds (chat, comments, board create/delete) are
      // single-sender: their records carry the sending mark while the
      // dispatch is on the wire, so the park branch must clear it.
      hadSendingMark: () => SINGLE_SENDER_KINDS.has(record.kind),
      // #267 — a re-send (post-park, or the replay itself) is queued.
      requeued: () => requeuedSends.has(record.id),
    });
    return async () => {
      markSending(record.id);
      try {
        const ack = await authorSend();
        notifySettled(record.id, 'ack');
        return ack;
      } catch (error) {
        notifySettled(record.id, parksQueued(error) ? 'park' : 'fail');
        throw error;
      } finally {
        unmarkSending(record.id);
      }
    };
  };

  let disposed = false;
  let draining = false;
  let drainAgain = false;

  function kick(): void {
    if (disposed) return;
    if (draining) {
      drainAgain = true;
      return;
    }
    draining = true;
    void (async () => {
      try {
        const who = userId();
        if (!who || connectivity() === 'offline') return;
        await withOutboxLock(who, async () => {
          const queued = await outboxListAll(who);
          let rearm = false;
          for (const record of queued) {
            if (disposed) return;
            if (!owns(record) || wasCancelled(record.id)) continue;
            if (record.state) continue; // refused: the queue owns it now
            const mine = claimed.has(record.id);
            // Another live surface owns the send — leave it alone.
            if (!mine && hasLiveAuthor(record.id)) continue;
            // A record whose author's dispatch is on the wire
            // elsewhere (a fresh sending mark): don't send it a second
            // time. The pass re-arms once the mark clears or ages out.
            if (!mine && markedSending(record)) {
              rearm = true;
              continue;
            }
            const op = engine.ops().find((entry) => entry.id === record.id && !entry.remote);
            if (op?.status === 'failed') {
              if (!takeRetry(record.id)) continue; // the failures tray owns it
              claimed.add(record.id);
              claimAuthor(record.id);
              settles.delete(record.id);
              engine.retry(record.id);
              await awaitSettled(record.id);
              continue;
            }
            if (op && op.status === 'inFlight' && !held.has(record.id)) continue; // sending now
            if (!op) {
              // #267 rule 3 — a quietly-retired refusal retried from
              // the queue panel: the op left the list without failing,
              // so it enters the engine fresh (rebuilt from the record
              // through the builder rehydrate captured) and this pass
              // resumes it right below, visibly pending again.
              if (builder && !claimed.has(record.id) && takeRetry(record.id)) {
                const spec = builder(record);
                if (spec) {
                  spec.parkOnTransport = parked(record);
                  spec.send = tracked(record, spec.send as () => Promise<unknown>);
                  engine.replay(spec, record.id);
                  requeuedSends.add(record.id);
                  held.add(record.id);
                  claimed.add(record.id);
                  claimAuthor(record.id);
                  flush();
                  // Fall through: the resume below dispatches it.
                } else {
                  continue;
                }
              } else {
                // Adoption happened at replay (mount) only; a record
                // that arrives later is the app drainer's to send
                // directly.
                continue;
              }
            }
            // An earlier park's verdict must not answer this attempt.
            settles.delete(record.id);
            if (engine.resume(record.id)) {
              held.delete(record.id);
              await awaitSettled(record.id);
            }
            // Offline parks stop the pass (queue order resumes on the
            // next kick); a server rejection is already surfaced — keep
            // draining.
            if (settles.get(record.id) === 'park') return;
          }
          if (rearm && !disposed) {
            setTimeout(() => {
              if (!disposed) kick();
            }, SENDING_TTL_MS);
          }
        });
      } catch {
        // The queue is durable — the next kick retries.
      } finally {
        draining = false;
        if (drainAgain && !disposed) {
          drainAgain = false;
          kick();
        }
      }
    })();
  }

  const wake = () => kick();
  const stopListening = isServer
    ? () => {}
    : onConnectivityChange(() => {
        if (!disposed) wake();
      });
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
  const stopPoke = registerQueuePoke(kick);
  const stopCancel = registerQueueCancel((records) => {
    for (const { id } of records) {
      engine.cancel(id);
      held.delete(id);
      requeuedSends.delete(id);
      // Let a drain waiting on this op move on.
      if (claimed.has(id)) notifySettled(id, 'fail');
    }
  });

  return {
    author: (record, send) => {
      // Persist FIRST (the crash-after-this window keeps the write),
      // with the sending mark — a concurrent adoption must not send
      // the same record while this dispatch is on the wire.
      const marked: OutboxRecord = SINGLE_SENDER_KINDS.has(record.kind)
        ? { ...record, sendingAt: Date.now() }
        : record;
      void outboxEnqueue(marked).catch(() => {});
      claimed.add(record.id);
      claimAuthor(record.id);
      return {
        send: tracked(marked, send),
        parkOnTransport: parked(marked),
      };
    },
    rehydrate: async (buildSpec) => {
      try {
        const who = userId();
        if (!who) return;
        // #267 — the drain's panel-retry path rebuilds quietly-retired
        // ops through this builder: capture it for the surface's life.
        builder = buildSpec;
        const queued = await outboxListAll(who);
        for (const record of queued) {
          if (disposed) return;
          if (!owns(record) || record.state || wasCancelled(record.id)) continue;
          if (hasLiveAuthor(record.id)) continue;
          if (engine.ops().some((op) => op.id === record.id)) continue;
          const spec = buildSpec(record);
          if (!spec) continue;
          spec.parkOnTransport = parked(record);
          spec.send = tracked(record, spec.send as () => Promise<unknown>);
          // #267 — a replayed op is a queued change by definition: a
          // later refusal is the queue panel's alone (no toast, no
          // tray — the engine retires the op quietly).
          spec.requeuedSend = () => true;
          engine.replay(spec, record.id);
          requeuedSends.add(record.id);
          held.add(record.id);
          claimed.add(record.id);
          claimAuthor(record.id);
        }
        kick();
      } catch {
        // The queue is durable — a failed rehydrate is retried by the
        // next kick (connectivity, focus, a queue poke). Never let the
        // fire-and-forget caller see a rejection.
      }
    },
    kick,
    dispose: () => {
      disposed = true;
      stopListening();
      stopFocusWake();
      stopPoke();
      stopCancel();
      for (const id of claimed) releaseAuthor(id);
      claimed.clear();
      held.clear();
      requeuedSends.clear();
      builder = null;
    },
  };
}
