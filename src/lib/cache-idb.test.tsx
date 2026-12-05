// The IndexedDB backend under a fake IndexedDB — the path the memory
// fallback tests never touch. jsdom has no `indexedDB`, so the fake is
// installed globally before the first cache call (openDb is lazy: the
// backend resolves on first use, not at import). It implements exactly
// the surface cache.ts's wrapper drives — open/upgrade, one object
// store, get/put/delete/clear/openCursor — with each operation settling
// on a macrotask like the real thing.
import { afterEach, describe, expect, it } from 'vitest';

import { __testAge, cacheClear, cacheDelete, cacheGet, cacheGetAll, cachePut } from './cache';

/** cachePut is fire-and-forget by design; tests wait a macrotask so
 *  every pending write (and any sweep it triggered) has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

// ── the fake ────────────────────────────────────────────────────────────

type Row = { at: number; value: unknown };

/** Released when the work a request kicked off has fully drained —
 *  the transaction completes only when its pending count hits zero
 *  (real IDB keeps a transaction alive while its requests run). */
type TxGate = { track(): void; release(): void };

class FakeRequest<T> {
  result: T | undefined;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(private gate?: TxGate) {}
  /** Settle on a macrotask, like a real IDB request; release the
   *  transaction gate after the handler (and anything it started
   *  synchronously — a cursor advance) has run. */
  settle(result: T) {
    setTimeout(() => {
      this.result = result;
      this.onsuccess?.();
      this.gate?.release();
    }, 0);
  }
  /** Re-fire after a cursor advance (result already updated). */
  refire() {
    setTimeout(() => {
      this.onsuccess?.();
      this.gate?.release();
    }, 0);
  }
}

/** One cursor walks the store's rows in insertion order; `continue()`
 *  advances and re-fires the owning request's onsuccess. */
class FakeCursor {
  key = '';
  value: Row | undefined;
  constructor(private advance: (cursor: FakeCursor) => void) {}
  continue() {
    this.advance(this);
  }
}

class FakeObjectStore {
  constructor(
    private rows: Map<string, Row>,
    private gate: TxGate,
  ) {}
  get(key: string) {
    this.gate.track();
    const request = new FakeRequest<Row | undefined>(this.gate);
    request.settle(this.rows.get(key));
    return request;
  }
  put(value: Row, key: string) {
    this.gate.track();
    const request = new FakeRequest<undefined>(this.gate);
    this.rows.set(key, value);
    request.settle(undefined);
    return request;
  }
  delete(key: string) {
    this.gate.track();
    const request = new FakeRequest<undefined>(this.gate);
    this.rows.delete(key);
    request.settle(undefined);
    return request;
  }
  clear() {
    this.gate.track();
    const request = new FakeRequest<undefined>(this.gate);
    this.rows.clear();
    request.settle(undefined);
    return request;
  }
  openCursor() {
    this.gate.track();
    const request = new FakeRequest<FakeCursor | null>(this.gate);
    const entries = [...this.rows];
    // The cursor already points at entries[0]; the first continue()
    // advances past it.
    let index = 0;
    const cursor = new FakeCursor((c) => {
      this.gate.track();
      const next = entries[++index];
      if (!next) {
        request.result = null;
      } else {
        c.key = next[0];
        c.value = next[1];
      }
      request.refire();
    });
    const first = entries[0];
    if (first) {
      cursor.key = first[0];
      cursor.value = first[1];
      request.result = cursor;
    } else {
      request.result = null;
    }
    request.refire();
    return request;
  }
}

class FakeTransaction {
  oncomplete: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private pending = 0;
  private completed = false;
  constructor(private store: FakeObjectStore) {}
  objectStore(): FakeObjectStore {
    return this.store;
  }
  /** A request (or a cursor step) is in flight; completion waits. */
  track() {
    this.pending++;
  }
  /** The request's work drained: one unit off the pending count, then
   *  a tick later, complete the transaction if nothing is left (exactly
   *  once). */
  release() {
    this.pending--;
    setTimeout(() => {
      if (this.pending > 0 || this.completed) return;
      this.completed = true;
      this.oncomplete?.();
    }, 0);
  }
}

class FakeDb {
  objectStoreNames = ['entries'];
  constructor(private rows: Map<string, Row>) {}
  transaction(): FakeTransaction {
    const tx = new FakeTransaction(null!);
    const gate: TxGate = {
      track: () => tx.track(),
      release: () => tx.release(),
    };
    (tx as { objectStore(): FakeObjectStore }).objectStore = () =>
      new FakeObjectStore(this.rows, gate);
    return tx;
  }
  deleteObjectStore() {}
  createObjectStore() {}
}

// The one upgrade cache.ts needs: wipe the stores, create the entries
// store. The fake keeps the rows (the version never changes in tests).
class FakeOpenRequest extends FakeRequest<FakeDb> {
  onupgradeneeded: (() => void) | null = null;
  onblocked: (() => void) | null = null;
}

const rows = new Map<string, Row>();
(globalThis as { indexedDB?: unknown }).indexedDB = {
  open(_name: string, _version: number) {
    const request = new FakeOpenRequest();
    request.settle(new FakeDb(rows));
    return request;
  },
};

// ── the tests ───────────────────────────────────────────────────────────

describe('client cache — IndexedDB backend', () => {
  afterEach(async () => {
    cacheClear();
    await settle();
  });

  it('round-trips a value through IndexedDB', async () => {
    cachePut('card:c1', { title: 'hello' });
    await settle();
    expect(rows.has('card:c1')).toBe(true);
    expect(await cacheGet<{ title: string }>('card:c1')).toEqual({ title: 'hello' });
  });

  it('deletes one entry (cacheDelete)', async () => {
    cachePut('card:c1', 'v');
    cachePut('card:c2', 'v');
    await settle();
    cacheDelete('card:c1');
    await settle();
    expect(rows.has('card:c1')).toBe(false);
    expect(await cacheGet('card:c1')).toBeNull();
    expect(await cacheGet('card:c2')).toBe('v');
  });

  it('reads every entry under a prefix in one walk (cacheGetAll)', async () => {
    cachePut('card:c1', 'a');
    cachePut('card:c2', 'b');
    cachePut('list:l1', 'c');
    await settle();
    const values = await cacheGetAll<string>('card:');
    expect(values.sort()).toEqual(['a', 'b']);
  });

  it('a prefix entry past the TTL reads as a miss (and is deleted)', async () => {
    cachePut('card:old', 'a');
    cachePut('card:fresh', 'b');
    await settle();
    await __testAge('card:old', 31 * 24 * 60 * 60 * 1000);
    expect(await cacheGetAll<string>('card:')).toEqual(['b']);
    expect(rows.has('card:old')).toBe(false);
  });

  it('survives a put/delete interleaving with the LRU sweep (25th write)', async () => {
    for (let i = 0; i < 30; i++) cachePut(`card:k${i}`, i);
    cacheDelete('card:k0');
    await settle();
    expect(await cacheGet('card:k0')).toBeNull();
    expect(await cacheGet('card:k29')).toBe(29);
  });
});
