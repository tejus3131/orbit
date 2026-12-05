// The sign-out body's contract (#273): the device's push-subscription
// row is removed BEFORE the session ends, and a removal failure never
// blocks the sign-out — push is the delivery nicety, the session end is
// the point. Both collaborators are stubbed at the module boundary; the
// form actions themselves need the router, so the composition under
// test is the body they share.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

const { removePushSubscription, signOut } = vi.hoisted(() => ({
  removePushSubscription: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('./push', () => ({ removePushSubscription }));
vi.mock('../server/supabase', () => ({
  createSupabaseRequestClient: () => ({ auth: { signOut } }),
}));

import { signOutBody } from './auth';

// 'use server' functions refuse to run outside the request scope — the
// framework's AsyncLocalStorage under a Symbol.for key, the same harness
// as boards/search.test.ts.
const requestScope = new AsyncLocalStorage<RequestEvent>();
beforeAll(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('solid.RequestContext')] = requestScope;
});
const runInScope = <T>(fn: () => Promise<T>): Promise<T> =>
  requestScope.run(createRequestEvent(new Request('https://preview.orbit.test/sign-out')), fn);

beforeEach(() => {
  removePushSubscription.mockReset().mockResolvedValue(true);
  signOut.mockReset().mockResolvedValue({ error: null });
});

describe('signOutBody', () => {
  it('removes the push subscription by endpoint, then ends the local session', async () => {
    await runInScope(() => signOutBody('local', 'https://push.example.test/ep'));
    expect(removePushSubscription).toHaveBeenCalledWith('https://push.example.test/ep');
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('ends the global session for sign-out-everywhere', async () => {
    await runInScope(() => signOutBody('global', 'https://push.example.test/ep'));
    expect(signOut).toHaveBeenCalledWith({ scope: 'global' });
  });

  it('signs out even when the removal throws — push never blocks sign-out', async () => {
    removePushSubscription.mockRejectedValue(new Error('network down'));
    await expect(
      runInScope(() => signOutBody('local', 'https://push.example.test/ep')),
    ).resolves.toBeUndefined();
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});
