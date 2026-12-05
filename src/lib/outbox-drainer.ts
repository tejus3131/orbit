// The app-wide outbox drainer (#256): ONE drainer per browser, mounted
// once from App.tsx, that sends the queued records NO live surface owns
// — a change made on a board that is no longer open, a chat message
// whose panel closed, a dashboard board create/delete — from ANY
// screen, on app start when online and on every reconnect.
//
// It shares the per-user Web Lock with every other drain (the open
// board's, the panels' — outbox-authors.ts), and lists the queue FRESH
// between sends: a record another pass ACKed is already deleted (ACKs
// delete before their lock releases), so two passes can never both
// send it. Records a live surface owns (recordOwnedHere) are left
// alone — taking them over would double-send the kinds with no
// server-side dedupe yet (#257 closed cards only).
//
// Per-entity order + dependent holds (#256): records send in enqueue
// order, and a record awaiting a temp id minted by an earlier record
// still in the queue WAITS — its create goes first, the ACK resolves
// the durable id into the follower, and the pass's next loop reads the
// REWRITTEN payload.
//
// It never runs under a different signed-in user: the pass reads the
// session user first and lists only that user's records; an explicit
// sign-out purges the queue outright (ADR-0022 point 6).
import { onCleanup } from 'solid-js';
import { isServer } from '@solidjs/web';

import { connectivity, onConnectivityChange } from './offline-state';
import { isTransportFailure } from './errors/network';
import { errorCodeOf } from './errors/catalogue';
import { backoffDelayMs, classifyFailure } from './retry-policy';
import { registerOutboxSync } from './background-sync';
import { expectedGuard, sendFor, type CardSends } from './board-outbox';
import type { BoardOpPayload } from './board-ops';
import {
  addComment,
  createBoard,
  createCard,
  createList,
  deleteBoard,
  deleteList,
  getBoardSnapshot,
  moveCard,
  postBoardMessage,
  resolveCard,
  unresolveCard,
  updateBoard,
  updateCard,
  updateList,
} from './boards';
import {
  CHAT_QUEUE_KIND,
  isAuthRefusal,
  markedSending,
  REPEAT_UNSAFE_KINDS,
  recordOwnedHere,
  registerQueuePoke,
  SENDING_TTL_MS,
  refusalReason,
  resolveTempIntoFollowers,
  tempIdsAwaitedBy,
  tempIdsMintedBy,
  wasCancelled,
  withOutboxLock,
} from './outbox-authors';
import { outboxListAll, outboxRemoveAsync, outboxUpdate } from './outbox-store';

/** The direct sends, wired to the REAL server functions — the open
 *  board's route injects its own copy into its controller; the
 *  drainer owns these for everything that is not open anywhere. */
const SENDS: CardSends = {
  createCard: (listId, title, clientOp) => createCard(listId, title, clientOp),
  moveCard: (cardId, listId, position, expected) =>
    moveCard(
      cardId,
      listId,
      position,
      expected?.list_id ? { list_id: expected.list_id } : undefined,
    ),
  updateCard: (cardId, patch, clientOp, expected) =>
    updateCard(cardId, patch, clientOp, expectedGuard(expected)),
  resolveCard: (cardId) => resolveCard(cardId),
  unresolveCard: (cardId) => unresolveCard(cardId),
  createList: (boardId, name, clientOp) => createList(boardId, name, clientOp),
  updateList: (listId, patch) => updateList(listId, patch),
  deleteList: (listId) => deleteList(listId),
  updateBoard: (boardId, patch) => updateBoard(boardId, patch),
  addComment: (cardId, body, clientOp, cardClientOp) =>
    addComment(cardId, body, clientOp, cardClientOp),
};

/** Send one record directly — the send rebuilt from its stored payload,
 *  no mounted engine needed. */
export async function sendDirect(record: import('./outbox-store').OutboxRecord): Promise<unknown> {
  const payload = record.payload as BoardOpPayload & {
    board?: { name?: string; description?: string; client_op?: string | null };
    boardId?: string;
    body?: string;
    clientOp?: string;
    teamTarget?: string | null;
  };
  // The board chat's posts: postBoardMessage under the board id. Checked
  // by RECORD kind before the registry rebuild — a chat op's payload
  // calls itself 'comment-created', which would send it as a card comment.
  if (record.kind === CHAT_QUEUE_KIND) {
    return postBoardMessage(record.boardId, payload.body ?? '', payload.clientOp ?? '');
  }
  // The board registry's kinds: the same rebuild the open board's drain
  // uses (board-outbox.sendFor), over the real server calls.
  const send = sendFor(record, SENDS);
  if (send) return send();
  // The dashboard's board create: the same call the dashboard's engine
  // send makes, under the payload's client_op (the idempotency stamp)
  // and its team target.
  if (record.kind === 'board-created') {
    return createBoard(
      payload.board?.name ?? '',
      payload.board?.client_op ?? null,
      payload.board?.description ?? '',
      payload.teamTarget ?? null,
    );
  }
  // …and its board delete.
  if (record.kind === 'board-deleted') {
    return deleteBoard(payload.boardId ?? record.boardId);
  }
  throw new Error(`The offline queue cannot send a ${record.kind}`);
}

/** After a create's ACK, write the minted durable id into the follower
 *  records still referencing the temp one — the same resolution the
 *  authoring surfaces do (outbox-authors), so the next loop reads the
 *  REWRITTEN payloads and the dependents send real ids. */
async function resolveFollowers(
  userId: string,
  record: import('./outbox-store').OutboxRecord,
  ack: unknown,
): Promise<void> {
  const temps = tempIdsMintedBy(record);
  if (temps.length === 0) return;
  let durableId: string | undefined;
  if (typeof ack === 'string') durableId = ack;
  else if (typeof (ack as { id?: string } | null)?.id === 'string') {
    durableId = (ack as { id: string }).id;
  } else if (record.kind === 'create-list') {
    // The list create's ACK is ok-only: the durable id comes off a fresh
    // snapshot, keyed by the create's stamp.
    const payload = record.payload as { clientOp?: string };
    if (typeof payload?.clientOp === 'string') {
      const snapshot = await getBoardSnapshot(record.boardId).catch(() => null);
      durableId = snapshot?.lists.find((l) => l.client_op === payload.clientOp)?.id;
    }
  }
  if (!durableId) return;
  for (const temp of temps) {
    await resolveTempIntoFollowers(userId, record.boardId, temp, durableId).catch(() => {});
  }
}

/** Whether a record that failed retryably may be sent again: a coded
 *  refusal (the rate limit) wrote nothing, so any kind may wait; an
 *  uncoded 5xx may have landed, so only kinds safe to repeat re-send. */
export function safeToResend(code: unknown, kind: string): boolean {
  return Boolean(code) || !REPEAT_UNSAFE_KINDS.has(kind);
}

/** Mount the app-wide drainer (through mountOfflineQueue, App.tsx,
 *  once): wakes on app start when online, on every reconnect from any
 *  screen, on focus/visibility, and on queue retries/cancels. The user
 *  accessor is the session memo — the drainer NEVER runs under a
 *  different signed-in user: it lists only that user's records, and an
 *  explicit sign-out purges the queue outright. Returns the manual kick
 *  (tests). */
export function createOutboxDrainer(userId: () => string | null | undefined): {
  kick: () => void;
} {
  if (isServer) return { kick: () => {} };

  let running = false;
  let rerun = false;
  // A server that answered "not now" is asked again on the app's one
  // backoff schedule; attempts count per record for this page's life.
  const attempts = new Map<string, number>();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function retryLater(id: string, retryAfterMs = 0): void {
    const attempt = (attempts.get(id) ?? 0) + 1;
    attempts.set(id, attempt);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(kick, Math.max(backoffDelayMs(attempt), retryAfterMs));
    // A parked write may outlive this tab's timers (a backgrounded tab
    // throttles them): hold a Background Sync tag so the browser wakes
    // the drain when connectivity returns (#145). Best-effort.
    void registerOutboxSync();
  }

  /** One pass: send every unowned, unrefused, unheld record in order. */
  async function pass(user: string): Promise<void> {
    if (connectivity() === 'offline') return;
    // Re-list between sends: a create's ACK rewrites its followers'
    // temp ids, and the next record must read the REWRITTEN payload.
    // The queue is capped (500) — the re-lists stay cheap. One send per
    // record per pass: a delete or a state write that failed must not
    // turn the re-list into a resend loop.
    const tried = new Set<string>();
    for (;;) {
      const queued = await outboxListAll(user);
      if (queued.length === 0) return;
      // Dependent holds (#256): a record awaiting a temp id an earlier
      // record still in the queue mints can never go first.
      const minted = new Set(queued.flatMap((record) => tempIdsMintedBy(record)));
      const next = queued.find(
        (record) =>
          !tried.has(record.id) &&
          !wasCancelled(record.id) &&
          !recordOwnedHere(record) &&
          !record.state &&
          !markedSending(record) &&
          tempIdsAwaitedBy(record).every((id) => !minted.has(id)),
      );
      if (!next) {
        // A record marked 'sending' by a page that closed mid-send is
        // free once the mark ages out — come back for it.
        if (queued.some((record) => !record.state && markedSending(record))) {
          clearTimeout(retryTimer);
          retryTimer = setTimeout(kick, SENDING_TTL_MS);
        }
        return;
      }
      tried.add(next.id);
      try {
        const ack = await sendDirect(next);
        // The write is durable: resolve its temp id into the follower
        // records, then delete the record — both BEFORE the lock can
        // release (the exactly-once ordering every drain relies on).
        await resolveFollowers(user, next, ack);
        await outboxRemoveAsync(user, next.id).catch(() => {});
      } catch (error) {
        if (isAuthRefusal(error)) {
          // The session, not the change (#251): keep the record waiting
          // for the sign-in round trip; stop the pass.
          return;
        }
        const code = errorCodeOf(error);
        if (!code && isTransportFailure(error)) return; // offline — resume on the next wake
        const verdict = classifyFailure(error);
        if (verdict.retryable && safeToResend(code, next.kind)) {
          retryLater(next.id, verdict.retryAfterMs);
          return; // the record stays waiting, and queue order holds
        }
        // A refusal (#256): mark the record failed/conflict with the
        // plain reason — never silently dropped, never retried forever —
        // and keep draining the rest.
        const state = code === 'CONFLICT' ? 'conflict' : 'failed';
        await outboxUpdate(user, next.id, { state, reason: refusalReason(error) }).catch(() => {});
      }
    }
  }

  function kick(): void {
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    void (async () => {
      try {
        const who = userId() ?? null;
        if (!who) return;
        // The lock is keyed by the session user — the pass cannot run
        // under anyone else's queue.
        await withOutboxLock(who, () => pass(who));
      } catch {
        // The queue is durable — the next wake retries.
      } finally {
        running = false;
        if (rerun) {
          rerun = false;
          kick();
        }
      }
    })();
  }

  // The wake-ups: app start (this mount, when online), every reconnect
  // from any screen, focus/visibility, and queue retries/cancels. The
  // connectivity flip also (re)holds the Background Sync tag (#145) —
  // the browser's own wake when connectivity returns, covering a tab
  // whose timers are throttled. And the SW's sync event forwards the
  // same wake as a message: the tag fired, now the ONE drainer drains.
  const stopListening = onConnectivityChange(() => {
    kick();
    void registerOutboxSync();
  });
  const stopPoke = registerQueuePoke(kick);
  const wake = () => kick();
  const onVisible = () => {
    if (document.visibilityState === 'visible') wake();
  };
  const onSwMessage = (event: MessageEvent) => {
    if ((event.data as { type?: string } | null)?.type === 'orbit-drain-outbox') kick();
  };
  addEventListener('focus', wake);
  document.addEventListener('visibilitychange', onVisible);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', onSwMessage);
  }
  kick();
  onCleanup(() => {
    clearTimeout(retryTimer);
    removeEventListener('focus', wake);
    document.removeEventListener('visibilitychange', onVisible);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    }
    stopListening();
    stopPoke();
  });
  return { kick };
}
