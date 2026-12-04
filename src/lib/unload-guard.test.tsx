// #146's unload decision, pinned: the warning fires only at the
// intersection of unsaved work and a non-durable queue.
import { describe, expect, it } from 'vitest';

import { shouldWarnOnUnload } from './unload-guard';

describe('shouldWarnOnUnload (#146)', () => {
  it('warns only when pending work has no durable copy', () => {
    expect(shouldWarnOnUnload(0, false)).toBe(false);
    expect(shouldWarnOnUnload(0, true)).toBe(false);
    expect(shouldWarnOnUnload(1, true)).toBe(false);
    expect(shouldWarnOnUnload(1, false)).toBe(true);
    expect(shouldWarnOnUnload(3, false)).toBe(true);
  });
});
