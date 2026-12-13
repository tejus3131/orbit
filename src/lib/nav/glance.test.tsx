import { describe, expect, it, vi } from 'vitest';

import { openGlance, isGlance } from './glance';
import { currentEntry, installHistory } from './history';

describe('glance', () => {
  it('gives its step to wherever you go from it', () => {
    installHistory();
    window.history.pushState({}, '', '/a');
    const under = currentEntry()!;
    const glance = openGlance(vi.fn());
    const length = window.history.length;
    expect(isGlance()).toBe(true);
    expect(currentEntry()!.orbEntry).toBe(under.orbEntry);

    glance.release();
    window.history.pushState({}, '', '/b');

    expect(window.history.length).toBe(length);
    expect(isGlance()).toBe(false);
    expect(currentEntry()).toMatchObject({ orbPrev: '/a', orbDepth: under.orbDepth + 1 });
  });
});
