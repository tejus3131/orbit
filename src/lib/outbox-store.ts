// The persistent outbox (card #144, ADR-0023): every queued op is user
// content, so it must survive a reload, a tab close and a crash. Each
// record is a plain serialisable payload — the op's closures (apply /
// send / echo) are REBUILT from it through the op registry
// (board-ops.ts) when it replays, exactly like a relayed op already is.
//
// Storage mirrors lib/cache.ts: IndexedDB in the browser, an in-memory
// Map everywhere else (jsdom, old browsers), a hard no-op on the server.
// Writes are fire-and-forget — a persistence failure degrades to the
// pre-#144 in-memory outbox, it never breaks an edit.
//
// Queue policy (ADR-0022, authoritative):
//   * records expire after 7 days
//   * at most 500 queued ops, a warning at 400
//   * the queue is scoped to the signed-in user: another account's
//     records are invisible, and it is purged on explicit sign-out
import { isServer } from '@solidjs/web';

const DB_NAME = 'orbit-outbox';
const STORE = 'ops';
/** Bump to wipe the queue on upgrade: record shapes are not migrated.
 *  The op-kind vocabulary is append-only (kept ops stay kept), so a
 *  bump only happens when THIS record shape itself changes. */
// #256 — v2: records gained summary/expected/state/reason. Old rows
// lack them; rather than migrating a queue that is by definition
// transient (the 7-day TTL bounds it), the bump wipes and the user's
// undelivered edits revert to durable state (the pre-#144 semantics
// they were written under).
const VERSION = 2;

/** A queued op older than this never replays (ADR-0022 point 3). */
export const OUTBOX_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** The hard cap; a full queue refuses new records (the op behaves like
 *  today: it fails with a surfaced error instead of queueing forever). */
export const OUTBOX_MAX_OPS = 500;
/** The warning threshold (ADR-0022 point 3). */
export const OUTBOX_WARN_AT = 400;

/** One queued op. `payload` is the registry payload (serialisable by
 *  construction — the same shape the realtime relay already carries). */
export type OutboxRecord = {
  /** The engine op id — the record and the engine op share it. */
  id: string;
  userId: string;
  boardId: string;
  kind: string;
  payload: unknown;
  enqueuedAt: number;
  attempts: number;
  /** The IDB row's auto-increment key (assigned by the store on write;
   *  the in-memory backend leaves it undefined). Enqueue order. */
  seq?: number;
  /** #256 — the enqueue-time human summary, a plain sentence ("Move
   *  “Fix login” to Done"). Persisted because the queue is read from
   *  screens that never saw the op's view. */
  summary?: string;
  /** #256 — what the user saw when they acted: a move carries the
   *  previous list ({ list_id }), an update the previous values of its
   *  changed fields. #257's server-side conflict check consumes it;
   *  retryQueued(…, { applyAnyway }) drops it. */
  expected?: unknown;
  /** #256 — a server REFUSAL, persisted so it survives a reload and is
   *  never retried forever: the record stays until the user retries or
   *  cancels it (absent = waiting). */
  state?: 'failed' | 'conflict';
  /** #256 — the refusal's plain reason ("That list no longer exists"). */
  reason?: string;
  /** #256 — when the author's dispatch left (a transient in-store mark,
   *  written only for kinds with NO server-side dedupe — a comment, a
   *  chat message, a list or board create: two in-flight sends would
   *  double-write them). The ACK deletes the record (mark with it), a
   *  park CLEARS it (cross-tab adoption is safe then — every drain
   *  lists fresh under the shared lock), and a crashed tab leaves the
   *  mark to age out: adoption skips a fresh mark, never a stale one. */
  sendingAt?: number;
};

interface Backend {
  all(userId: string): Promise<OutboxRecord[]>;
  add(record: OutboxRecord): Promise<void>;
  addMany(records: OutboxRecord[]): Promise<void>;
  delete(userId: string, id: string): Promise<void>;
  purge(userId: string): Promise<void>;
}

// ── in-memory fallback ───────────────────────────────────────────────────

function memoryBackend(): Backend {
  const rows = new Map<string, OutboxRecord>();
  const key = (userId: string, id: string) => `${userId}:${id}`;
  return {
    async all(userId) {
      return [...rows.values()].filter((row) => row.userId === userId);
    },
    async add(record) {
      rows.set(key(record.userId, record.id), record);
    },
    async addMany(records) {
      for (const record of records) rows.set(key(record.userId, record.id), record);
    },
    async delete(userId, id) {
      rows.delete(key(userId, id));
    },
    async purge(userId) {
      for (const [k, row] of rows) if (row.userId === userId) rows.delete(k);
    },
  };
}

// ── IndexedDB backend ────────────────────────────────────────────────────

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      const request = indexedDB.open(DB_NAME, VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        // A version bump wipes: record shapes are not migrated (a
        // payload the registry can no longer rebuild must never replay).
        for (const name of Array.from(db.objectStoreNames)) {
          if (name !== STORE) db.deleteObjectStore(name);
        }
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'seq', autoIncrement: true });
        }
      };
      request.onsuccess = () => resolve(request.result);
      // A blocked/failed open degrades to the in-memory queue — the
      // pre-#144 behavior — never to a broken edit.
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

function idbBackend(): Promise<Backend | null> {
  return openDb().then((db) => {
    if (!db) return null;
    const tx = <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = run(transaction.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    return {
      async all(userId) {
        const rows = await tx<OutboxRecord[]>('readonly', (store) => store.getAll());
        return rows.filter((row) => row.userId === userId);
      },
      async add(record) {
        await tx('readwrite', (store) => store.put(record));
      },
      async addMany(records) {
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction(STORE, 'readwrite');
          const store = transaction.objectStore(STORE);
          for (const record of records) store.put(record);
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
        });
      },
      async delete(userId, id) {
        const rows = await tx<OutboxRecord[]>('readonly', (store) => store.getAll());
        for (const row of rows) {
          if (row.userId === userId && row.id === id) {
            await tx('readwrite', (store) => store.delete(row.seq as number));
          }
        }
      },
      async purge(userId) {
        const rows = await tx<OutboxRecord[]>('readonly', (store) => store.getAll());
        const seqs = rows.filter((row) => row.userId === userId).map((row) => row.seq as number);
        if (seqs.length === 0) return;
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction(STORE, 'readwrite');
          const store = transaction.objectStore(STORE);
          for (const seq of seqs) store.delete(seq);
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
        });
      },
    };
  });
}

let backendPromise: Promise<Backend> | null = null;

// #146 — flipped once the REAL IndexedDB backend answers: only then do
// queued records survive a reload (the in-memory fallback dies with the
// tab). The unload guard reads it to warn before work would be lost.
let durable = false;

function backend(): Promise<Backend> {
  // On the server there is no queue — every call no-ops.
  if (isServer) return Promise.resolve(memoryBackend());
  if (!backendPromise) {
    backendPromise = idbBackend().then((real) => {
      durable = real !== null;
      return real ?? memoryBackend();
    });
  }
  return backendPromise;
}

/** True once the durable IndexedDB backend has answered — records
 * written now survive a reload. False while it is still opening, and
 * when storage is unavailable (private mode, blocked IDB) and the
 * queue degraded to memory. */
export function outboxIsDurable(): boolean {
  return durable;
}

/** The count AFTER which a caller should warn (ADR-0022's 400). */
export function outboxWarnDepth(depth: number): boolean {
  return depth >= OUTBOX_WARN_AT;
}

// ── change notifications (#256) ───────────────────────────────────────────
// The public queue API (offline-queue.ts) keeps a snapshot cache for its
// synchronous reads; these fire-and-forget pokes are what refresh it and
// every listener (the future queue panel). Microtask-coalesced: a drain
// pass deletes a dozen records and the cache recomputes once.
const outboxListeners = new Set<() => void>();
let notifyQueued = false;

function notifyOutboxChanged(): void {
  if (notifyQueued) return;
  notifyQueued = true;
  void Promise.resolve().then(() => {
    notifyQueued = false;
    for (const listener of outboxListeners) listener();
  });
}

/** Subscribe to queue changes (enqueues, ACK deletions, state patches,
 *  purges). Returns the unsubscribe function. */
export function onOutboxChanged(listener: () => void): () => void {
  outboxListeners.add(listener);
  return () => outboxListeners.delete(listener);
}

/** Persist a queued op. Returns false when the queue is at the cap
 *  (ADR-0022 point 3): the caller then does NOT mark the op
 *  park-on-transport, so a transport failure surfaces as a normal
 *  failed op instead of parking an unpersistable edit forever. */
export async function outboxEnqueue(record: OutboxRecord): Promise<boolean> {
  const store = await backend();
  const mine = await store.all(record.userId);
  if (mine.some((row) => row.id === record.id)) return true; // re-enqueue is a no-op
  if (mine.length >= OUTBOX_MAX_OPS) return false;
  await store.add(record);
  notifyOutboxChanged();
  return true;
}

/** Drop a record — its op ACKed and echoed (or was dismissed /
 *  superseded): nothing left to replay. Fire-and-forget. */
export function outboxRemove(userId: string, id: string): void {
  void (async () => {
    const store = await backend();
    await store.delete(userId, id);
    notifyOutboxChanged();
  })();
}

/** The awaitable twin of outboxRemove: the drain deletes a record on
 *  its op's ACK — the write is DURABLE at that point, earlier than the
 *  echo — and the delete must land BEFORE the drain's lock releases, or
 *  another tab's pass would list the ACKed record and re-send it (the
 *  server's idempotency absorbs the send, but the queue stays quiet
 *  instead). */
export async function outboxRemoveAsync(userId: string, id: string): Promise<void> {
  const store = await backend();
  await store.delete(userId, id);
  notifyOutboxChanged();
}

/** The user's queued ops for one board, in ENQUEUE order, with expired
 *  records pruned as they surface (the 7-day cap, ADR-0022 point 3).
 *  Insertion order is the drain order — the store's rows are keyed by a
 *  monotonically increasing sequence, so no re-sort is needed. */
export async function outboxList(userId: string, boardId: string): Promise<OutboxRecord[]> {
  const store = await backend();
  const mine = await store.all(userId);
  const fresh: OutboxRecord[] = [];
  for (const row of mine) {
    if (Date.now() - row.enqueuedAt > OUTBOX_TTL_MS) {
      outboxRemove(userId, row.id);
      continue;
    }
    if (row.boardId === boardId) fresh.push(row);
  }
  return fresh;
}

/** #256 — the user's whole queue (every board), in ENQUEUE order with
 *  expired records pruned. The app-wide drainer and the public queue
 *  API read this; the per-board drain keeps outboxList above. */
export async function outboxListAll(userId: string): Promise<OutboxRecord[]> {
  const store = await backend();
  const mine = await store.all(userId);
  const fresh: OutboxRecord[] = [];
  for (const row of mine) {
    if (Date.now() - row.enqueuedAt > OUTBOX_TTL_MS) {
      outboxRemove(userId, row.id);
      continue;
    }
    fresh.push(row);
  }
  return fresh;
}

/** #256 — patch a record in place (a refusal's state + reason, a retry
 *  clearing them, a temp-id rewrite into a follower). Keys whose value
 *  is `undefined` are REMOVED (a retry clears state/reason/expected;
 *  a stored `undefined` would resurface in structured clone). Returns
 *  the merged record, or null when it no longer exists (ACKed or
 *  canceled while the patch was in flight — the caller treats that as
 *  done). */
export async function outboxUpdate(
  userId: string,
  id: string,
  patch: Partial<OutboxRecord>,
): Promise<OutboxRecord | null> {
  const store = await backend();
  const mine = await store.all(userId);
  const row = mine.find((entry) => entry.id === id);
  if (!row) return null;
  const merged: OutboxRecord = { ...row };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete (merged as Record<string, unknown>)[key];
    else (merged as Record<string, unknown>)[key] = value;
  }
  await store.add(merged);
  notifyOutboxChanged();
  return merged;
}

/** Count one more drain attempt on a record (the retry budget's data,
 *  persisted so a crash mid-retry-loop keeps the history). */
export function outboxBumpAttempts(userId: string, id: string): void {
  void (async () => {
    const store = await backend();
    const mine = await store.all(userId);
    const row = mine.find((entry) => entry.id === id);
    if (row) await store.add({ ...row, attempts: row.attempts + 1 });
  })();
}

/** The user's whole queue depth (all boards) — the limit's warning
 *  signal and the cap's check live at the enqueue boundary. */
export async function outboxDepth(userId: string): Promise<number> {
  const store = await backend();
  return (await store.all(userId)).length;
}

/** Explicit sign-out (ADR-0022 point 6): the queue is user content, but
 *  it must never replay under another account — purge it. A session
 *  that merely EXPIRES keeps the queue (the same user returns). */
export function outboxPurgeUser(userId: string): void {
  void (async () => {
    const store = await backend();
    await store.purge(userId);
    notifyOutboxChanged();
  })();
}

/** Test-only: swap the backend (jsdom drives the controller without
 *  IndexedDB, or a suite wants isolation between cases). */
export function __setOutboxBackend(next: Backend | null): void {
  backendPromise = next ? Promise.resolve(next) : null;
}
