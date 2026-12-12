import { describe, expect, it } from 'vitest';

import { isPlace } from './resume';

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
