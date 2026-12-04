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
  killHeld,
  pokeQueues,
  tempIdsAwaitedBy,
  tempIdsMintedBy,
  isSending,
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

// The session user accessor, registered once by App.tsx's mount (the
// reactive memo lives in the Router context; the queue's callers —
// panels, drainers, the future queue panel — read it through this).
let userFn: () => string | null = () => null;

/** Wire the queue's user source and mount the app-wide drainer — the
 *  ONE call App.tsx makes (inside the Router context, next to the
 *  connection banner). */
export function mountOfflineQueue(userId: () => string | null | undefined): void {
  userFn = () => userId() ?? null;
  const drainer = createOutboxDrainer(userFn);
  // Session arrival: the drainer's mount-time kick runs BEFORE the
  // session query resolves (the raw memo read outside a tracking scope
  // throws and is swallowed), so records queued before this page
  // loaded would sit until the next connectivity flip. This effect
  // suspends on the async memo and kicks once the session lands — the
  // boot-effect pattern board-outbox uses. The effect itself is NOT
  // gated by isServer (createEffect consumes a hydration child id);
  // only its read is.
  createEffect(
    () => {
      if (isServer) return null;
      return userId() ?? null;
    },
    (who) => {
      if (who) drainer.kick();
    },
  );
}

/** The session user, when there is one. */
function currentUser(): string | null {
  return userFn();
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
  const who = currentUser();
  if (!who) return;
  records = await outboxListAll(who);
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
  // What this record mints; walk the chain collecting every record that
  // awaits a minted id.
  const minted = new Set(tempIdsMintedBy(seed));
  const found: string[] = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const record of records) {
      if (record.id === id || found.includes(record.id)) continue;
      if (tempIdsAwaitedBy(record).some((tempId) => minted.has(tempId))) {
        found.push(record.id);
        for (const next of tempIdsMintedBy(record)) minted.add(next);
        grew = true;
      }
    }
  }
  return found;
}

/** Cancel a queued op AND its dependents: their records are removed and
 *  any op still parked on a live surface is reverted there (engine
 *  failHeld through the held-kill registry). Returns every id removed. */
export async function cancelQueued(id: string): Promise<{ removed: string[] }> {
  const who = currentUser();
  if (!who) return { removed: [] };
  const removed = [id, ...dependentsOf(id)];
  // Kill first (the held op's revert), then delete: a parked op whose
  // record vanished would otherwise wedge its surface's drain.
  for (const target of removed) killHeld(target);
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
  const who = currentUser();
  if (!who) return;
  const patch: Partial<OutboxRecord> = { state: undefined, reason: undefined };
  if (options?.applyAnyway) patch.expected = undefined;
  await outboxUpdate(who, id, patch).catch(() => {});
  await refresh();
  pokeQueues();
}
