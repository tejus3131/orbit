// Client cache tests — the stale-while-revalidate contract: the seed
// paints instantly and is replaced by live truth, every live value warms
// the next open, and the store stays bounded (LRU + TTL). jsdom has no
// IndexedDB, so these run against the in-memory fallback — the IndexedDB
// wrapper is the same logic with a real store behind it.
import { createStore } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';

import {
  __testAge,
  cacheClear,
  cacheGet,
  cachePut,
  cachePurge,
  cacheSetUser,
  cachedStream,
  cancelSignal,
  cancellable,
  raceCancel,
} from './cache';
import { perfStats, setPerfSink } from './perf';

/** cachePut is fire-and-forget by design; tests wait a macrotask so every
 *  pending write (and any sweep it triggered) has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

async function* stream<T>(...values: T[]): AsyncGenerator<T> {
  for (const value of values) yield value;
}

describe('client cache', () => {
  afterEach(async () => {
    cacheClear();
    cacheSetUser('');
    await settle();
  });

  it('stores plain data when a row still holds store proxies', async () => {
    const [state] = createStore({ card: { id: 'c1', assignees: ['p1'] } });
    // The shape a patched card has: a new object holding the old row's array.
    cachePut('card:c1', { ...state.card, title: 'moved' });
    await settle();
    const stored = await cacheGet<{ assignees: string[] }>('card:c1');
    // What IndexedDB does on put; a proxy throws DataCloneError here.
    expect(structuredClone(stored)).toEqual({ id: 'c1', assignees: ['p1'], title: 'moved' });

    // Deeper: a board made of old rows and new ones.
    const board = { at: new Date(0), cards: [state.card, { id: 'c2', from: { ...state.card } }] };
    cachePut('board:b1', board);
    await settle();
    expect(structuredClone(await cacheGet('board:b1'))).toEqual({
      at: new Date(0),
      cards: [
        { id: 'c1', assignees: ['p1'] },
        { id: 'c2', from: { id: 'c1', assignees: ['p1'] } },
      ],
    });
  });

  it('round-trips a value', async () => {
    cachePut('k', { a: 1 });
    await settle();
    expect(await cacheGet<{ a: number }>('k')).toEqual({ a: 1 });
  });

  it('misses read as null', async () => {
    expect(await cacheGet('nope')).toBeNull();
  });

  it('expires entries past the TTL (the read deletes them)', async () => {
    cachePut('old', 'v');
    await settle();
    await __testAge('old', 31 * 24 * 60 * 60 * 1000);
    expect(await cacheGet('old')).toBeNull();
  });

  it('evicts the stalest entries past the cap (LRU)', async () => {
    // 1030 writes: the sweep at the 1025th sees ≥1025 entries and trims
    // back to the 1000 freshest. The oldest 25 always age out; the exact
    // 26th–30th depend on write interleaving, so the test pins the
    // invariants.
    for (let i = 1; i <= 1030; i++) cachePut(`k${i}`, i);
    await settle();
    expect(await cacheGet('k1')).toBeNull();
    expect(await cacheGet('k25')).toBeNull();
    expect(await cacheGet('k31')).toBe(31);
    expect(await cacheGet('k1030')).toBe(1030);
  });

  it('clear drops everything (sign-out)', async () => {
    cachePut('a', 1);
    cachePut('b', 2);
    await settle();
    cacheClear();
    await settle();
    expect(await cacheGet('a')).toBeNull();
    expect(await cacheGet('b')).toBeNull();
  });

  // ── #114: the sign-out purge's race brake ────────────────────────────
  // The offline predownload and a live stream's last value have writes
  // stepping around a sign-out's purge; nothing of the ended session
  // may re-land on the disk the purge just cleaned.

  it('the purge drops landed and stepping writes alike (#114)', async () => {
    cacheSetUser('u1');
    cachePut('landed', 1);
    await settle();
    expect(await cacheGet('landed')).toBe(1); // it was there
    cachePurge(); // the sign-out purge
    cachePut('stepping', 2); // a background writer's next step
    cacheSetUser('u2'); // the session read flips: a new scope
    await settle();
    cacheSetUser('u1');
    expect(await cacheGet('landed')).toBeNull(); // removed by the purge
    expect(await cacheGet('stepping')).toBeNull(); // never re-landed
    cacheSetUser('');
  });

  it('a write in flight across the purge is dropped (#114)', async () => {
    cacheSetUser('u1');
    cachePut('k', 'stale'); // in flight — the async store write hasn't run
    cachePurge(); // the sign-out purge lands mid-flight
    cacheSetUser('u2'); // the session read flips: a new scope
    await settle();
    cacheSetUser('u1');
    expect(await cacheGet('k')).toBeNull(); // never landed
    cacheSetUser('');
  });

  it('writes stay latched from a purge until the next scope (#114)', async () => {
    cacheSetUser('u1');
    cachePut('a', 1);
    await settle();
    cachePurge(); // the background writers keep stepping…
    cachePut('b', 2); // …but their writes must not land
    await settle();
    expect(await cacheGet('b')).toBeNull();
    cacheSetUser('u1'); // a scope re-opens writes (a sign-in does)
    cachePut('c', 3);
    await settle();
    expect(await cacheGet('c')).toBe(3);
    cacheSetUser('');
  });

  it('a write whose user changed mid-flight is dropped (#114)', async () => {
    cacheSetUser('u1');
    cachePut('k', 'old scope'); // captured u1…
    cacheSetUser('u2'); // …but the session flipped before it landed
    await settle();
    cacheSetUser('u1');
    expect(await cacheGet('k')).toBeNull();
    cacheSetUser('');
  });

  it('cachedStream: cold open yields live values and warms the cache', async () => {
    const seen: number[] = [];
    for await (const value of cachedStream('cs', () => stream(7, 8))) {
      seen.push(value);
    }
    expect(seen).toEqual([7, 8]);
    await settle(); // writes are fire-and-forget
    expect(await cacheGet<number>('cs')).toBe(8);
  });

  it('cachedStream: warm open seeds the cached page first, live revalidates', async () => {
    for await (const value of cachedStream('cs2', () => stream(7, 8))) void value;
    await settle();
    const seen: number[] = [];
    for await (const value of cachedStream('cs2', () => stream(9))) seen.push(value);
    // The cached 8 paints immediately, then the live 9 replaces it — and
    // the cache now holds the live truth.
    expect(seen).toEqual([8, 9]);
    await settle();
    expect(await cacheGet<number[]>('cs2')).toBe(9);
  });

  it('scopes every key to the current user (stale sessions cannot leak)', async () => {
    cacheSetUser('u1');
    cachePut('k', 'v1');
    await settle();
    cacheSetUser('u2');
    expect(await cacheGet('k')).toBeNull(); // u2 cannot read u1's entry
    cacheSetUser('u1');
    expect(await cacheGet('k')).toBe('v1'); // untouched for u1
  });

  it('cachedStream: liveMark ends at the first live value', async () => {
    const seen: number[] = [];
    for await (const value of cachedStream('cs4', () => stream(5), 'cs-live')) {
      seen.push(value);
    }
    expect(seen).toEqual([5]);
    const mark = perfStats().find((row) => row.label === 'cs-live');
    expect(mark).toMatchObject({ count: 1 });
  });

  it('cachedStream: the open mark is stamped warm on a cache paint, cold on a fetch', async () => {
    const taps: Array<{ label: string; warm?: boolean }> = [];
    setPerfSink((label, _duration, _at, warm) => taps.push({ label, warm }));
    try {
      // Cold: no cache — the first live value ends the open.
      for await (const value of cachedStream('cs5', () => stream(1), 'cs5-live', 'cs5-open'))
        void value;
      await settle(); // the live write lands in the cache
      // Warm: the cached seed paints, then live revalidates.
      for await (const value of cachedStream('cs5', () => stream(2), 'cs5-live', 'cs5-open'))
        void value;
      expect(taps).toEqual([
        { label: 'cs5-open', warm: false },
        { label: 'cs5-live', warm: undefined },
        { label: 'cs5-open', warm: true },
        { label: 'cs5-live', warm: undefined },
      ]);
    } finally {
      setPerfSink(null);
    }
  });

  it('cachedStream: a source error before any paint records a cold open', async () => {
    const taps: Array<{ label: string; warm?: boolean }> = [];
    setPerfSink((label, _duration, _at, warm) => taps.push({ label, warm }));
    try {
      await expect(async () => {
        for await (const value of cachedStream(
          'cs6',
          () => {
            throw new Error('source died');
          },
          'cs6-live',
          'cs6-open',
        )) {
          void value;
        }
      }).rejects.toThrow('source died');
      expect(taps).toEqual([
        { label: 'cs6-open', warm: false },
        { label: 'cs6-live', warm: undefined },
      ]);
    } finally {
      setPerfSink(null);
    }
  });

  it('cachedStream: a source error propagates after any seed', async () => {
    cachePut('cs3', 'cached');
    await settle();
    const seen: string[] = [];
    await expect(async () => {
      for await (const value of cachedStream<string>('cs3', () => {
        throw new Error('source died');
      })) {
        seen.push(value);
      }
    }).rejects.toThrow('source died');
    expect(seen).toEqual(['cached']);
  });

  // ── #241: stream lifetime ────────────────────────────────────────────
  // A quiet live channel parks `next()` forever, and a generator
  // suspended at that await can never run its finally — so the consumer
  // of a live chain needs an out-of-band stop. `cancellable` is that
  // stop: cancel settles the parked pull AND closes the delegate; the
  // cascade hook carries the cancellation down multi-generator chains
  // (see the docblock in cache.ts — this is what unwinds a route's
  // sources to the router's synchronous release).

  it('cancellable: cancel settles the parked pull with done and stays done', async () => {
    async function* quiet(): AsyncGenerator<number> {
      yield 1;
      await new Promise<void>(() => {}); // a quiet channel parks forever
    }
    const stream = cancellable(quiet());
    const iterator = stream[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toBe(1);
    const parked = iterator.next(); // parks on the quiet channel
    stream.cancel();
    expect((await parked).done).toBe(true); // settled out-of-band
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
    expect(stream.cancelled).toBe(true);
    stream.cancel(); // idempotent
    expect((await iterator.next()).done).toBe(true);
  });

  it('cancellable: cancel returns a closeable delegate immediately (the router shape)', async () => {
    const log: string[] = [];
    const stream = cancellable<number>({
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<number>>(() => {}), // parks
        return: () => {
          log.push('return');
          return Promise.resolve({ done: true, value: undefined });
        },
      }),
    });
    const parked = stream[Symbol.asyncIterator]().next();
    stream.cancel();
    // The raw subscriber iterator's return() ran SYNCHRONOUSLY with the
    // cancel — the wire releases at route leave, not when the parked
    // pull would have settled (never).
    expect(log).toEqual(['return']);
    expect((await parked).done).toBe(true);
  });

  it('cancellable: a for-await break closes the delegate like an explicit cancel', async () => {
    const log: string[] = [];
    const stream = cancellable<number>({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.resolve({ done: false, value: 1 }),
        return: () => {
          log.push('return');
          return Promise.resolve({ done: true, value: undefined });
        },
      }),
    });
    for await (const value of stream) {
      expect(value).toBe(1);
      break; // a consumer ending its loop must release the chain
    }
    expect(log).toEqual(['return']);
    expect(stream.cancelled).toBe(true);
  });

  it('cancellable: the cascade hook runs on cancel, carrying it down the chain', async () => {
    async function* quiet(): AsyncGenerator<number> {
      yield 1;
      await new Promise<void>(() => {});
    }
    const log: string[] = [];
    const inner = cancellable(quiet());
    const outer = cancellable(quiet(), () => {
      log.push('cascade');
      inner.cancel(); // the layer below unwinds with us
    });
    const iterator = outer[Symbol.asyncIterator]();
    await iterator.next(); // 1
    const parked = iterator.next(); // parks on the quiet channel
    outer.cancel();
    expect((await parked).done).toBe(true);
    expect(log).toEqual(['cascade']);
    expect(inner.cancelled).toBe(true);
  });

  it('raceCancel: the signal wins against a parked pull, a live pull passes through, a losing rejection never surfaces', async () => {
    const fired = cancelSignal();
    fired.fire();
    // A pull parked BEFORE the cancel (the quiet channel) loses the race
    // the moment the signal fires; its much-later rejection surfaces
    // nowhere (the derived catch). A rejection that already settled does
    // NOT lose — a dying channel surfaces its error even mid-cancel —
    // which is why the fixture rejects only after the race is over.
    let reject!: (error: unknown) => void;
    const parked = new Promise<IteratorResult<number>>((_, fail) => {
      reject = fail;
    });
    expect(await raceCancel(parked, fired)).toBe('cancelled');
    reject(new Error('late'));
    const live = cancelSignal();
    expect(await raceCancel(Promise.resolve({ done: false as const, value: 5 }), live)).toEqual({
      done: false,
      value: 5,
    });
  });

  it('cachedStream: cancel settles the consumer and releases the live source (#241)', async () => {
    const log: string[] = [];
    // A quiet channel that never yields: the open is still cold (in
    // flight) when the owner cancels — an abandonment, not an open.
    const live: AsyncIterable<number> = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<number>>(() => {}), // parks forever
        return: () => {
          log.push('return');
          return Promise.resolve({ done: true, value: undefined });
        },
      }),
    };
    const stream = cachedStream('cs4', () => live, 'cs4-live', 'cs4-open');
    const iterator = stream[Symbol.asyncIterator]();
    const parked = iterator.next(); // the cold open parks on the quiet channel
    stream.cancel();
    expect((await parked).done).toBe(true); // the consumer settles immediately
    // The unwind behind it (generator resume → inner.cancel → the
    // source's return) is a microtask chain; a macrotask drains it.
    await settle();
    expect(log).toEqual(['return']); // the source's subscriber returned
    // An abandoned open cancels its perf marks, never records them.
    const marks = perfStats();
    expect(marks.find((m) => m.label === 'cs4-open')).toBeUndefined();
    expect(marks.find((m) => m.label === 'cs4-live')).toBeUndefined();
  });
});
