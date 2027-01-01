// The Phase 1 client cache — the read-side half of the performance plan
// (docs/architecture/performance.md). One small store per device, stale-while-revalidate
// on every open path:
//
//   open  → paint from cache instantly; the live producer revalidates
//   live  → every yielded value refreshes the cache, so the next open
//           is warm (and other viewers' changes land in the cache with it)
//
// The rules it keeps (docs/standards/performance-rules.md, "Cache hygiene"):
//   * never blocks the open — reads are ~1 ms, writes are fire-and-forget
//   * never grows unbounded — LRU by last-write plus a TTL for abandoned
//     keys (revoked boards, deleted cards age out)
//   * never breaks the app — every failure path degrades to "no cache"
//
// Storage: IndexedDB when the browser has it, an in-memory Map otherwise
// (old browsers; jsdom). On the server everything is a no-op — the cache
// is about what the BROWSER waits for.
import { isServer } from '@solidjs/web';
import { snapshot } from 'solid-js';
import { perfCancel, perfEnd, perfStart } from './perf';
import { telemetryCacheAccess } from './telemetry';

const DB_NAME = 'orbit-cache';
const STORE = 'entries';
/** Bump to wipe every cached entry on upgrade (shapes change with it). */
// 2: content ids became person team ids.
const VERSION = 3;

/** Entries kept before the LRU sweep starts deleting the stalest. The
 *  offline contract (#254) raised this from 300: the cache is what an
 *  offline reload paints from, so a month of boards stays warm. */
const MAX_ENTRIES = 1000;
/** An entry older than this reads as a miss (and is deleted). 30 days
 *  (#254): the offline shell's data horizon. */
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** LRU sweeps run every Nth write — cheap amortized, never per-write. */
const SWEEP_EVERY = 25;

type Entry = { at: number; value: unknown };

interface Backend {
  get(key: string): Promise<Entry | null>;
  put(key: string, entry: Entry): Promise<void>;
  delete(key: string): Promise<void>;
  all(): Promise<{ key: string; at: number }[]>;
  /** Every entry whose key starts with `prefix` — the per-entity
   *  hydration read (ADR-2: all of a type's `type:id` rows in one walk). */
  readPrefix(prefix: string): Promise<{ key: string; at: number; value: unknown }[]>;
  clear(): Promise<void>;
}

// ── in-memory fallback ───────────────────────────────────────────────────

function memoryBackend(): Backend {
  const map = new Map<string, Entry>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async put(key, entry) {
      map.set(key, entry);
    },
    async delete(key) {
      map.delete(key);
    },
    async all() {
      return [...map].map(([key, entry]) => ({ key, at: entry.at }));
    },
    async readPrefix(prefix) {
      return [...map]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, entry]) => ({ key, at: entry.at, value: entry.value }));
    },
    async clear() {
      map.clear();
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
        // A version bump wipes: cached shapes are not migrated, they are
        // refetched — that is the whole point of revalidation.
        for (const name of Array.from(db.objectStoreNames)) {
          db.deleteObjectStore(name);
        }
        db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      // A cache that fails to open is no cache — never an app failure.
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

function idbBackend(): Promise<Backend> {
  return openDb().then((db) => {
    if (!db) return memoryBackend();
    const withStore = <T>(
      mode: IDBTransactionMode,
      work: (store: IDBObjectStore) => IDBRequest | null,
      collect: (request: IDBRequest | null) => T,
    ): Promise<T> =>
      new Promise((resolve) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(collect(request));
        tx.onabort = tx.onerror = () => resolve(collect(null));
      });
    return {
      get(key) {
        return withStore<Entry | null>(
          'readonly',
          (store) => store.get(key),
          (request) => (request?.result as Entry | undefined) ?? null,
        );
      },
      put(key, entry) {
        return withStore<void>(
          'readwrite',
          (store) => store.put(entry, key),
          () => {},
        );
      },
      delete(key) {
        return withStore<void>(
          'readwrite',
          (store) => store.delete(key),
          () => {},
        );
      },
      all() {
        // The LRU sweep's walk: every key with its write time. Capped at
        // MAX_ENTRIES, so this stays small even in the worst case.
        return new Promise((resolve) => {
          const rows: { key: string; at: number }[] = [];
          const tx = db.transaction(STORE, 'readonly');
          const request = tx.objectStore(STORE).openCursor();
          request.onsuccess = () => {
            const cursor = request.result;
            if (cursor) {
              rows.push({ key: String(cursor.key), at: (cursor.value as Entry).at });
              cursor.continue();
            }
          };
          tx.oncomplete = () => resolve(rows);
          tx.onabort = tx.onerror = () => resolve(rows);
        });
      },
      readPrefix(prefix) {
        // One cursor walk for the whole prefix — hydration reads a type's
        // rows in a single transaction, not N+ gets.
        return new Promise((resolve) => {
          const rows: { key: string; at: number; value: unknown }[] = [];
          const tx = db.transaction(STORE, 'readonly');
          const request = tx.objectStore(STORE).openCursor();
          request.onsuccess = () => {
            const cursor = request.result;
            if (cursor) {
              const key = String(cursor.key);
              if (key.startsWith(prefix))
                rows.push({
                  key,
                  at: (cursor.value as Entry).at,
                  value: (cursor.value as Entry).value,
                });
              cursor.continue();
            }
          };
          tx.oncomplete = () => resolve(rows);
          tx.onabort = tx.onerror = () => resolve(rows);
        });
      },
      clear() {
        return withStore<void>(
          'readwrite',
          (store) => store.clear(),
          () => {},
        );
      },
    };
  });
}

// ── the public surface ──────────────────────────────────────────────────

let backendPromise: Promise<Backend> | null = null;
let writes = 0;

function backend(): Promise<Backend> {
  // On the server there is no cache — every call no-ops (the callers'
  // seeds read null, their writes vanish).
  if (isServer) return Promise.resolve(memoryBackend());
  if (!backendPromise) backendPromise = idbBackend();
  return backendPromise;
}

/** The signed-in user's id — every key is scoped to it, so another
 *  account's entries are unreachable and simply age out (sessions that
 *  end without the sign-out form — expiry, a 401 bounce, a lost race —
 *  cannot leak the previous user's content into a warm seed). */
let userId = '';

/** #114 — the clear/purge race brakes, two halves:
 *  `generation` retires writes whose flight spans any clear (a
 *  background writer — the offline predownload, a live stream's last
 *  value — that started before the clear must not land after it), and
 *  `purged` latches writes OFF from a PURGE (the sign-out path) until
 *  the next scope arrives: those same background writers keep stepping
 *  in the moments between the purge and the session read's flip, and
 *  without the latch their next step re-lands the ended session's data
 *  on the disk the purge just cleaned. `cacheSetUser` re-opens writes;
 *  a captured-scope check retires anything that outlives its own user. */
let generation = 0;
let purged = false;

/** Settles once the boot-time user scope is known. */
let scopeKnown: Promise<unknown> = Promise.resolve();

/** Hold reads and writes until `until` settles. A cold offline load
 *  learns who is signed in from IndexedDB (lib/offline-identity.ts), and
 *  a board list read before that lands would miss under no scope. */
export function cacheHoldForScope(until: Promise<unknown>): void {
  scopeKnown = until;
}

/** Scope the store to a user (App watches the session and calls this).
 *  A new scope re-opens writes — see `purged` (#114). */
export function cacheSetUser(id: string): void {
  userId = id;
  purged = false;
}

function scoped(key: string): string {
  // The unprefixed mode is the test harness's (cache.test.tsx drives its
  // whole suite through it). Production never touches a key unscoped:
  // every cacheGet/cachePut awaits `backend()` before calling scoped(),
  // so the key is computed in a microtask — after the synchronous
  // commit pass where App applies cacheSetUser — and every cache surface
  // mounts inside an authed gate besides. A surface that ever touches
  // keys synchronously before user scoping must harden here (no-op
  // reads) instead of leaning on this fallback.
  return userId ? `${userId}:${key}` : key;
}

/** Read a cached value. A miss (or an entry past its TTL) is null —
 *  the caller paints nothing and the live producer serves as before. */
export async function cacheGet<T>(key: string): Promise<T | null> {
  await scopeKnown;
  const store = await backend();
  const entry = await store.get(scoped(key));
  // The taxonomy's cache_hit/cache_miss counter — aggregated per
  // (type, minute) by the sink; a Map increment, never a send per read.
  const hit = !!entry && Date.now() - entry.at <= TTL_MS;
  telemetryCacheAccess(key, hit, Date.now());
  if (!entry) return null;
  if (!hit) {
    void store.delete(scoped(key));
    return null;
  }
  return entry.value as T;
}

/** Callers pass new objects that still hold store rows. Those are proxies,
 *  which IndexedDB refuses to clone (DataCloneError), and `snapshot` only
 *  unwraps what is a store itself. */
function plainData(value: unknown): unknown {
  const own = snapshot(value);
  if (own !== value || own === null || typeof own !== 'object') return own;
  if (Array.isArray(own)) return own.map(plainData);
  if (Object.getPrototypeOf(own) !== Object.prototype) return own;
  return Object.fromEntries(Object.entries(own).map(([key, held]) => [key, plainData(held)]));
}

/** Fire-and-forget write: never blocks, never throws. A write whose
 *  flight spans a clear is dropped, and from a purge (the sign-out
 *  path, #114) writes stay off until the next scope arrives — the
 *  session that produced them has ended. Every Nth write a sweep
 *  retires entries past the TTL and trims the store back to
 *  MAX_ENTRIES (LRU by last write). */
export function cachePut(key: string, value: unknown): void {
  // As of this call: the store may change before the write.
  const plain = plainData(value);
  void (async () => {
    if (purged) return;
    await scopeKnown;
    const at = generation;
    const scope = userId;
    const store = await backend();
    if (purged || at !== generation || scope !== userId) return;
    await store.put(scoped(key), { at: Date.now(), value: plain });
    writes++;
    if (writes % SWEEP_EVERY === 0) {
      const now = Date.now();
      const entries = await store.all();
      // Age first (the TTL is proactive here, not just lazy on read)…
      for (const entry of entries) {
        if (now - entry.at > TTL_MS) await store.delete(entry.key);
      }
      // …then count: the stalest beyond the cap age out.
      const fresh = entries.filter((entry) => now - entry.at <= TTL_MS);
      if (fresh.length > MAX_ENTRIES) {
        fresh.sort((a, b) => a.at - b.at);
        for (const victim of fresh.slice(0, fresh.length - MAX_ENTRIES)) {
          await store.delete(victim.key);
        }
      }
    }
  })();
}

/** Drop one entry (the per-entity cache's invalidation: a durable
 *  merge — removeMember, removeTeam — deletes what it supersedes, so a
 *  later cold paint cannot resurrect the removed row). Fire-and-forget,
 *  never throws; a delete whose flight spans a clear or a scope change
 *  is dropped, same brake as cachePut — it must never delete a key a
 *  NEWER write has just landed. */
export function cacheDelete(key: string): void {
  void (async () => {
    if (purged) return; // the purge owns the disk; nothing left to delete
    await scopeKnown;
    const at = generation;
    const scope = userId;
    const store = await backend();
    if (purged || at !== generation || scope !== userId) return;
    await store.delete(scoped(key));
  })();
}

/** Read every entry under a key prefix (the per-entity hydration read:
 *  all of a type's `type:id` rows in one walk). Entries past the TTL
 *  read as misses and are deleted, exactly like cacheGet. No per-key
 *  telemetry — the bulk read is one hydration, not N cache accesses. */
export async function cacheGetAll<T>(prefix: string): Promise<T[]> {
  await scopeKnown;
  const store = await backend();
  const rows = await store.readPrefix(scoped(prefix));
  const now = Date.now();
  const out: T[] = [];
  for (const row of rows) {
    if (now - row.at > TTL_MS) {
      void store.delete(row.key);
      continue;
    }
    out.push(row.value as T);
  }
  return out;
}

/** Drop everything (the test harness's reset). Nothing in flight
 *  across the clear lands after it — but new writes do (a plain clear
 *  is not a session end; the sign-out path uses cachePurge). */
export function cacheClear(): void {
  generation++;
  void (async () => {
    const store = await backend();
    await store.clear();
  })();
}

/** The sign-out purge: drop everything AND hold writes off until the
 *  next scope arrives (#114) — nothing of the ended session may
 *  re-land on the disk this just cleaned, on a shared device. */
export function cachePurge(): void {
  generation++;
  purged = true;
  void (async () => {
    const store = await backend();
    await store.clear();
  })();
}

/** Ask the browser not to evict us under storage pressure (best-effort,
 *  once per session). */
export function cachePersist(): void {
  if (isServer) return;
  try {
    void navigator.storage?.persist?.()?.catch(() => {});
  } catch {
    // Storage API blocked — the cache stays best-effort.
  }
}

/** Test-only: age a stored entry past the TTL without waiting a week. */
export async function __testAge(key: string, byMs: number): Promise<void> {
  const store = await backend();
  const entry = await store.get(key);
  if (entry) await store.put(key, { ...entry, at: entry.at - byMs });
}

// ── the stale-while-revalidate wrapper ─────────────────────────────────

/**
 * A stream whose pending pull settles as done the moment `cancel()` is
 * called (#241). The lifetime problem this solves: an engine's pull loop
 * parks awaiting a quiet live channel (the router's subscriber iterator
 * resolves `next()` only when a value lands — a quiet board holds it
 * forever), and an async generator suspended at an `await` cannot finish
 * its `return()` until that await settles — so disposing the engine left
 * the source, its channel subscription and its HTTP wire open on every
 * route leave, until six leaked streams saturated the browser's
 * per-origin connection cap and the next open queued forever.
 *
 * `cancel()` closes the delegate too: its `return()` runs the for-await
 * close chain synchronously down to the router's channel release (the
 * router's iterator `return()` is synchronous), which drops the wire.
 */
export type CancellableStream<S> = AsyncIterable<S> & {
  cancel(): void;
  /** True once cancelled (or closed via the iterator's `return()`). */
  readonly cancelled: boolean;
};

/** The done result a cancelled (or exhausted) pull settles with. */
const DONE = { done: true, value: undefined } as IteratorResult<unknown, undefined>;

/** Wrap a delegate iterable so its consumer can always stop: settle the
 *  parked pull AND close the delegate (#241). Multiple concurrent pulls
 *  are not expected (the engine and Solid's async memo both pull one
 *  value at a time) but are kept correct anyway: one in-flight delegate
 *  pull at a time, waiters answered in order.
 *
 *  `cascade`, when given, runs on cancel — the composition hook that
 *  carries the cancellation one layer DOWN (the wiring that makes a
 *  multi-generator chain unwind: every generator parked on the layer
 *  below must have that layer's cancel triggered by hand, because a
 *  suspended generator cannot run any code — including its `finally` —
 *  until its current await settles). */
export function cancellable<S>(
  delegate: AsyncIterable<S>,
  cascade?: () => void,
): CancellableStream<S> {
  let iterator: AsyncIterator<S> | null = null;
  let cancelled = false;
  const waiters: Array<{
    resolve: (result: IteratorResult<S>) => void;
    reject: (error: unknown) => void;
  }> = [];

  const pump = () => {
    const pull = iterator!.next();
    pull.then(
      (result) => {
        const waiter = waiters.shift();
        waiter?.resolve(result);
        if (!cancelled && waiters.length > 0) pump();
      },
      (error: unknown) => {
        const waiter = waiters.shift();
        waiter?.reject(error);
        if (!cancelled && waiters.length > 0) pump();
      },
    );
  };

  const stop = () => {
    if (cancelled) return;
    cancelled = true;
    // The parked consumer settles FIRST — its return() can complete
    // without waiting on the delegate's close.
    for (const waiter of waiters.splice(0)) waiter.resolve(DONE as IteratorResult<S>);
    const closing = iterator?.return?.();
    // The delegate's close is best effort (a generator delegate parked on
    // a quiet channel finishes closing only once the cascade settles
    // that park). Never surface its rejection.
    if (closing && typeof (closing as PromiseLike<unknown>).then === 'function') {
      (closing as PromiseLike<unknown>).then(null, () => {});
    }
    iterator = null;
    cascade?.();
  };

  return {
    [Symbol.asyncIterator]() {
      return {
        next: (): Promise<IteratorResult<S>> => {
          if (cancelled) return Promise.resolve(DONE as IteratorResult<S>);
          if (waiters.length === 0) {
            try {
              iterator ??= delegate[Symbol.asyncIterator]();
            } catch (error) {
              return Promise.reject(error);
            }
            pump();
          }
          return new Promise((resolve, reject) => {
            waiters.push({ resolve, reject });
          });
        },
        // For-await close semantics (#241): a consumer ending its loop
        // (a break, a throw, or its own generator being closed at a
        // yield) releases the delegate exactly like an explicit cancel.
        return: () => {
          stop();
          return Promise.resolve(DONE as IteratorResult<S>);
        },
      };
    },
    cancel: stop,
    get cancelled() {
      return cancelled;
    },
  };
}

/**
 * A one-shot cancel signal (#241). A generator suspended at an `await`
 * cannot process its `return()` until that await settles — and a quiet
 * live channel parks its `next()` forever, so nothing upstream of the
 * channel can ever close. The signal is the out-of-band way to break
 * that park: pulls racing it settle the moment the stream's owner fires.
 * Never rejects; firing after the first time is a no-op.
 */
export type CancelSignal = { readonly promise: Promise<void>; fire(): void };

export function cancelSignal(): CancelSignal {
  let fire: (() => void) | null = null;
  const promise = new Promise<void>((resolve) => {
    fire = resolve;
  });
  return { promise, fire: () => fire?.() };
}

/**
 * Race one source pull against a cancel signal (#241). The losing pull
 * can never surface an unhandled rejection: the derived catch swallows
 * it while the race still passes a WINNING pull's settlement — rejection
 * included — through unchanged.
 */
export async function raceCancel<T>(
  pull: Promise<IteratorResult<T>>,
  signal: CancelSignal,
): Promise<IteratorResult<T> | 'cancelled'> {
  void pull.catch(() => {});
  return Promise.race([pull, signal.promise.then(() => 'cancelled' as const)]);
}

/**
 * Wrap a live stream source with the cache (docs/architecture/performance.md, layer 1):
 * a cached page — when one exists — yields FIRST so the engine's view
 * paints instantly, then every live value revalidates the view AND
 * refreshes the cache. The engine's merge reconciles the two (guards
 * protect in-flight ops; live rows replace cached rows), which is exactly
 * the "open from cache, refetch on open, verify" behavior card #45 asks
 * for. Cold opens (no cache) behave exactly like the unwrapped stream.
 *
 * `liveMark`, when given, measures the revalidation leg: open → first
 * LIVE value, regardless of what the seed painted. It ends on the first
 * live value or on a source error (a slow failure is still a slow open);
 * a stream that closes without yielding live values cancels it quietly.
 *
 * `openLabel`, when given, is the budgets-table open mark
 * (docs/architecture/performance.md) — and this wrapper is the only
 * place that can end it honestly: it starts when the stream source is
 * called and ends at the FIRST value, stamped warm when that value was
 * the cached seed (painted from the cache, the ≤100 ms budget) and cold
 * when it was the first live value (the ≤1.5 s p95 budget). A source
 * error before any value records a cold open — a slow failure is still
 * a slow open. The telemetry sink reads the stamp to split page_open /
 * panel_open p50s by warm/cold.
 */
export function cachedStream<S>(
  key: string,
  source: () => AsyncIterable<S> | Promise<AsyncIterable<S>>,
  liveMark?: string,
  openLabel?: string,
): CancellableStream<S> {
  // #241 — this stream owns its source's lifetime. `inner` adopts the
  // source the moment it resolves: our cancel must break the generator's
  // own parked pull (a plain for-await parks on a quiet channel forever),
  // which only cancelling the adopted source can do. `cancelled` mirrors
  // the wrapper's cancel for the generator's mark hygiene — the finally
  // cannot see the wrapper directly.
  let inner: CancellableStream<S> | null = null;
  let cancelled = false;
  return cancellable<S>(
    {
      async *[Symbol.asyncIterator]() {
        const liveToken = liveMark ? perfStart(liveMark) : 0;
        const openToken = openLabel ? perfStart(openLabel) : 0;
        let live = false;
        let painted = false; // the open mark ended (warm seed or first live value)
        let resolving: Promise<AsyncIterable<S>> | null = null;
        try {
          const cached = await cacheGet<S>(key);
          if (cached !== null) {
            painted = true;
            // Warm open: the seed IS the open's first paint.
            if (openLabel) perfEnd(openLabel, openToken, true);
            yield cached;
          }
          // source() runs HERE, after the seed — a source that throws
          // synchronously must not block the warm seed (the pinned
          // order), and its throw must run the finally below (the pinned
          // error marks). #241 keeps the promise in `resolving` so a
          // cancel landing mid-resolution can still close the iterable
          // nobody will ever pull.
          resolving = Promise.resolve(source());
          const iterable = await resolving;
          inner = cancellable<S>(iterable);
          if (cancelled) {
            // The owner left while the source was resolving (#241):
            // nothing will ever pull the adopted iterable — return it
            // NOW. Cancelling inner alone closes nothing: a wrapper no
            // pull ever started has no iterator of its own to return,
            // so the raw subscriber is closed by hand.
            inner.cancel();
            void iterable[Symbol.asyncIterator]().return?.();
            return;
          }
          for await (const value of inner) {
            if (!live) {
              live = true;
              // Cold open: the first live value is the open's first paint.
              if (openLabel && !painted) {
                painted = true;
                perfEnd(openLabel, openToken, false);
              }
              if (liveMark) perfEnd(liveMark, liveToken);
            }
            cachePut(key, value);
            yield value;
          }
          // The source ended without a value: the open still completes
          // (quietly cold — an empty stream paints an empty view), while
          // the revalidate mark is cancelled (nothing was revalidated).
          // A source WE cancelled is not an open at all — the finally
          // cancels the marks instead of recording a false cold open.
          if (!inner.cancelled) {
            if (openLabel && !painted) perfEnd(openLabel, openToken, false);
            if (liveMark && !live) perfCancel(liveMark, liveToken);
          }
        } finally {
          // Cancelled before the source was adopted: nothing else will
          // ever pull the resolved iterable — close it here (#241). A
          // rejected (or never-assigned — a source that threw
          // synchronously) resolution has nothing to close.
          if (!inner && resolving) {
            resolving.then(
              (iterable) => {
                void iterable[Symbol.asyncIterator]().return?.();
              },
              () => {},
            );
          }
          const abandoned = cancelled || (inner?.cancelled ?? false);
          // A source ERROR before any paint records — the timeline's
          // rule: a slow failure is still a slow open. (After a recorded
          // open above, this is a no-op.) A stream its owner abandoned
          // was never opened — its mark cancels, never records.
          if (openLabel && !painted) {
            if (abandoned) perfCancel(openLabel, openToken);
            else perfEnd(openLabel, openToken, false);
          }
          // The revalidate mark keeps its own, older semantics: recorded
          // when the stream died slow — source errors included, pinned by
          // the error tests — and cancelled only when the owner abandoned
          // the stream (or it ended quiet above): nothing was
          // revalidated, and an abandonment is not a revalidate sample.
          if (liveMark && !live) {
            if (abandoned) perfCancel(liveMark, liveToken);
            else perfEnd(liveMark, liveToken);
          }
        }
      },
    },
    () => {
      cancelled = true;
      inner?.cancel();
    },
  );
}
