// The public offline queue API (#256): what a queue panel (and any
// future surface) reads and drives. The exact contract:
//
//   type QueuedAction — one queued op, its state and plain sentence;
//   listQueue()       — the user's whole queue, every board;
//   subscribeQueue()  — change notifications (enqueues, ACKs, refusals,
//                       cancels, retries);
//   cancelQueued(id)  — remove an op AND its dependents (a rename of a
//                       list whose create is still queued goes too);
//   dependentsOf(id)  — what cancelQueued(id) would remove;
//   retryQueued(id)   — clear a refusal and send again; applyAnyway
//                       drops the captured expected state (#257's
//                       conflict guard) so the op applies whatever the
//                       server now holds.
//
// The snapshot is cached for the synchronous reads: store changes poke
// an async refresh (outbox-store's onOutboxChanged), and every listener
// hears the refreshed list. The session user owns the queue — a
// different signed-in user never sees or drains another's records (the
// store keys by user; an explicit sign-out purges it).
import { createEffect } from 'solid-js';
import { isServer } from '@solidjs/web';

import {
  announceCancel,
  pokeQueues,
  requestRetry,
  rowsMintedBy,
  rowsReferencedBy,
  isSending,
  onSendingChange,
} from './outbox-authors';
import { createOutboxDrainer } from './outbox-drainer';
import {
  onOutboxChanged,
  outboxListAll,
  outboxRemoveAsync,
  outboxUpdate,
  type OutboxRecord,
} from './outbox-store';

/** One queued op, as a panel shows it (#256's public shape). */
export type QueuedAction = {
  id: string;
  kind: string;
  /** The plain sentence captured at enqueue ("Move #12 “Fix login” to
   *  “Done”") — the queue is read from screens that never saw the op's
   *  view, so the sentence is persisted with the record. */
  summary: string;
  enqueuedAt: number;
  boardId?: string;
  state: 'waiting' | 'sending' | 'failed' | 'conflict';
  /** The refusal's plain reason, when state is failed/conflict. */
  reason?: string;
};

/** The cached queue snapshot (the sync reads) + its record mirror. */
let snapshot: QueuedAction[] = [];
let records: OutboxRecord[] = [];
let refreshing = false;
let poked = false;
const listeners = new Set<(queue: QueuedAction[]) => void>();

// The signed-in user, as a PLAIN value the mount's effect keeps
// current. Nothing here may read the session accessor directly: it is an
// async memo, and a read from App's body subscribes the whole app tree
// to it — the tree is then rebuilt, which mounts the queue again, and
// the page spins until it crashes.
let sessionUser: string | null = null;

/** Wire the queue's user source and mount the app-wide drainer — the
 *  ONE call App.tsx makes (inside the Router context, next to the
 *  connection banner). `userId` is read ONLY in the effect's compute
 *  (see sessionUser). The effect itself is NOT gated by isServer
 *  (createEffect consumes a hydration child id); only its read is. */
export function mountOfflineQueue(userId: () => string | null | undefined): void {
  const drainer = createOutboxDrainer(() => sessionUser);
  createEffect(
    () => (isServer ? null : (userId() ?? null)),
    (who) => {
      sessionUser = who;
      // A sign-out empties the panel's list; a sign-in fills it.
      scheduleRefresh();
      if (who) drainer.kick();
    },
  );
}

function toAction(record: OutboxRecord): QueuedAction {
  const state = record.state ?? (isSending(record.id) ? 'sending' : 'waiting');
  const action: QueuedAction = {
    id: record.id,
    kind: record.kind,
    summary: record.summary ?? 'Your change',
    enqueuedAt: record.enqueuedAt,
    state,
    ...(record.boardId ? { boardId: record.boardId } : {}),
    ...(record.reason ? { reason: record.reason } : {}),
  };
  return action;
}

/** Re-read the queue and notify (idempotent while a refresh runs). */
async function refresh(): Promise<void> {
  records = sessionUser ? await outboxListAll(sessionUser) : [];
  snapshot = records.map(toAction);
  for (const listener of listeners) listener(snapshot);
}

/** One coalesced refresh serves a burst of store changes — but a poke
 *  that lands MID-refresh is never dropped: the trailing refresh
 *  carries it. Dropping pokes would leave the snapshot stale until the
 *  next store change, and a burst of enqueues is exactly when a panel
 *  must catch up. */
function scheduleRefresh(): void {
  if (refreshing) {
    poked = true;
    return;
  }
  refreshing = true;
  void refresh()
    .catch(() => {})
    .finally(() => {
      refreshing = false;
      if (poked) {
        poked = false;
        scheduleRefresh();
      }
    });
}

/** Watch the store: every enqueue, ACK deletion, refusal patch, purge
 *  or cancel pokes one coalesced refresh. */
onOutboxChanged(scheduleRefresh);
/** And every in-flight flip (#270): the snapshot derives 'sending'
 *  from the live in-flight set, so a send's start and settle must poke
 *  the refresh too — a mid-send drop that parks the record makes no
 *  store change, and without this the row froze at 'sending' (the
 *  panel's Cancel never reappeared). */
onSendingChange(scheduleRefresh);

/** The user's whole queued queue (every board), in enqueue order. */
export function listQueue(): QueuedAction[] {
  return snapshot;
}

/** Subscribe to queue changes. Returns the unsubscribe function. */
export function subscribeQueue(listener: (queue: QueuedAction[]) => void): () => void {
  listeners.add(listener);
  // A new subscriber sees the latest snapshot immediately, and a fresh
  // read covers the window before this module's first change arrived.
  listener(snapshot);
  scheduleRefresh();
  return () => listeners.delete(listener);
}

/** The queued records whose send depends on `id`'s record — directly or
 *  through a chain (a create's temp id, which a follower awaits, which
 *  another follower awaits). What cancelQueued(id) removes. */
export function dependentsOf(id: string): string[] {
  const seed = records.find((record) => record.id === id);
  if (!seed) return [];
  // What this record creates; walk the chain collecting every record
  // attached to one of those rows.
  const minted = new Set(rowsMintedBy(seed));
  const found: string[] = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const record of records) {
      if (record.id === id || found.includes(record.id)) continue;
      if (rowsReferencedBy(record).some((row) => minted.has(row))) {
        found.push(record.id);
        for (const next of rowsMintedBy(record)) minted.add(next);
        grew = true;
      }
    }
  }
  return found;
}

/** Cancel a queued op AND its dependents: their records are removed and
 *  every surface holding one of those ops drops it, quietly. Returns
 *  every id removed. */
export async function cancelQueued(id: string): Promise<{ removed: string[] }> {
  const who = sessionUser;
  if (!who) return { removed: [] };
  const removed = [id, ...dependentsOf(id)];
  // Tell the surfaces first, then delete: a parked op whose record
  // vanished would otherwise wedge its surface's drain.
  announceCancel(records.filter((record) => removed.includes(record.id)));
  const gone: string[] = [];
  for (const target of removed) {
    await outboxRemoveAsync(who, target).catch(() => {});
    gone.push(target);
  }
  await refresh();
  return { removed: gone };
}

/** Retry a refused op: clear the refusal (and, with applyAnyway, drop
 *  the captured expected state so the change applies whatever the
 *  server now holds — #257's conflict guard) and wake every drain. */
export async function retryQueued(id: string, options?: { applyAnyway?: boolean }): Promise<void> {
  const who = sessionUser;
  if (!who) return;
  const patch: Partial<OutboxRecord> = { state: undefined, reason: undefined };
  if (options?.applyAnyway) patch.expected = undefined;
  await outboxUpdate(who, id, patch).catch(() => {});
  await refresh();
  requestRetry(id);
  pokeQueues();
}
