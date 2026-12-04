// The fault seam's contract (card #118): `?fault=<panel>` throws inside
// the named panel in dev builds — and is PROVABLY inert in a production
// build, because `import.meta.env.DEV` is a Vite build-time constant
// (statically `false` after the define). vi.stubEnv pins the production
// value the same way playground.test.tsx does for the cohort gate.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { injectedFault } from './dev-fault';

const stubLocation = (search: string) => {
  vi.stubGlobal('location', { search, assign: vi.fn() });
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('injectedFault (?fault=<panel>, the dev-only seam)', () => {
  it('injects for the named panel in a dev build', () => {
    stubLocation('?fault=chat&card=abc');
    expect(injectedFault('chat')).toBe(true);
  });

  it('does not inject for any other panel', () => {
    stubLocation('?fault=chat');
    expect(injectedFault('board')).toBe(false);
  });

  it('does not inject without the param', () => {
    stubLocation('?card=abc');
    expect(injectedFault('chat')).toBe(false);
  });

  it('is impossible in a production build: the env gate wins over the URL', () => {
    // The production shape of the build-time constant: DEV off.
    vi.stubEnv('DEV', false);
    stubLocation('?fault=chat');
    expect(injectedFault('chat')).toBe(false);
    expect(injectedFault('board')).toBe(false);
  });
});
