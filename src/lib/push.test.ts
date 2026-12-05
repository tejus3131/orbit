// The push-row removal (#273): one endpoint, best-effort — an empty
// endpoint no-ops, a rejecting delete never throws out of the action,
// and the row is named by endpoint alone.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

const { eq, del } = vi.hoisted(() => ({ eq: vi.fn(), del: vi.fn() }));

vi.mock('../server/supabase', () => ({
  createSupabaseRequestClient: () => ({ from: () => ({ delete: del }) }),
}));

import { removePushSubscription } from './push';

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
  eq.mockReset().mockResolvedValue({ error: null });
  del.mockReset().mockReturnValue({ eq });
});

describe('removePushSubscription', () => {
  it('deletes the row whose endpoint the browser named', async () => {
    await expect(
      runInScope(() => removePushSubscription('https://push.example.test/ep')),
    ).resolves.toBe(true);
    expect(del).toHaveBeenCalled();
    expect(eq).toHaveBeenCalledWith('endpoint', 'https://push.example.test/ep');
  });

  it('no-ops without an endpoint (push never set up on this browser)', async () => {
    await expect(runInScope(() => removePushSubscription(''))).resolves.toBe(false);
    expect(del).not.toHaveBeenCalled();
  });

  it('swallows a rejecting delete — sign-out proceeds regardless', async () => {
    eq.mockRejectedValue(new Error('fetch failed'));
    await expect(
      runInScope(() => removePushSubscription('https://push.example.test/ep')),
    ).resolves.toBe(false);
  });
});
