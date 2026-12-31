import { afterEach, describe, expect, it, vi } from 'vitest';

import { isPlace, openHref } from './resume';

const cacheGet = vi.hoisted(() => vi.fn<(key: string) => Promise<string | null>>());
vi.mock('../cache', () => ({ cacheGet, cachePut: vi.fn() }));

describe('which pages Orbit reopens on', () => {
  it('remembers real pages', () => {
    for (const path of ['/home', '/home/profile', '/w/1', '/w/1/b/2', '/w/1/people', '/search']) {
      expect(isPlace(path)).toBe(true);
    }
  });

  it('never remembers an address that only forwards', () => {
    for (const path of ['/open', '/b/1', '/t/1', '/p/1', '/u/1', '/s/abc', '/auth', '/']) {
      expect(isPlace(path)).toBe(false);
    }
  });
});

describe('storage that fails', () => {
  afterEach(() => vi.useRealTimers());

  it('opens Home when the device refuses the read', async () => {
    cacheGet.mockRejectedValueOnce(new Error('blocked'));
    expect(await openHref()).toBe('/home');
  });

  it('opens Home when the read never answers', async () => {
    vi.useFakeTimers();
    cacheGet.mockReturnValueOnce(new Promise(() => {}));
    const opened = openHref();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await opened).toBe('/home');
  });

  it('opens the last page when there is one', async () => {
    cacheGet.mockResolvedValueOnce('/w/1/b/2?card=3');
    expect(await openHref()).toBe('/w/1/b/2?card=3');
  });
});
