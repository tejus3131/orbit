// The IndexedDB backend under a fake IndexedDB — the path the memory
// fallback tests never touch. jsdom has no `indexedDB`, so the shared fake
// (cache-idb-fake.ts) is installed globally before the first cache call
// (openDb is lazy: the backend resolves on first use, not at import).
import { afterEach, describe, expect, it } from 'vitest';

import { __testAge, cacheClear, cacheDelete, cacheGet, cacheGetAll, cachePut } from './cache';
import { installFakeIdb } from './cache-idb-fake';

/** cachePut is fire-and-forget by design; tests wait a macrotask so
 *  every pending write (and any sweep it triggered) has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

const rows = installFakeIdb();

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
