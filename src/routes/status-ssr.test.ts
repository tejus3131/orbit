// @vitest-environment node
// The SSR half of the wired status pages (card #119 acceptance 2): where
// a variant is wired into a route, the response carries the variant's
// HTTP status — the 404 catch-all 404s, the signed-out /profile 401s.
// Node environment because the response stub and httpStatus live on the
// server posture of @solidjs/web.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

// The profile preload reads the session through getMe(); the stub keeps
// the test off the network — null is the signed-out shape.
vi.mock('../lib/auth', () => ({ getMe: vi.fn(async () => null) }));

// The request scope is the framework's AsyncLocalStorage under a
// Symbol.for key (the same contract guard.preload.test uses).
const requestScope = new AsyncLocalStorage<RequestEvent>();
beforeAll(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('solid.RequestContext')] = requestScope;
});

describe('SSR status codes of the wired status pages', () => {
  it('the 404 catch-all route sets 404 before the head flushes', async () => {
    const { route } = await import('./[...404]');
    const event = createRequestEvent(new Request('https://orbit.test/definitely-not-a-page'));
    await requestScope.run(event, () => route.preload());
    expect(event.response.status).toBe(404);
  });

  it('a signed-out account page sets 401 — the 401 page rides a real 401', async () => {
    const { route } = await import('./home/[section]');
    const event = createRequestEvent(new Request('https://orbit.test/home/profile'));
    await requestScope.run(event, () => route.preload());
    expect(event.response.status).toBe(401);
  });
});
