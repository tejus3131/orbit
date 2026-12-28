// @vitest-environment node
// The first-party PostHog proxy's contract (docs/runbooks/posthog.md,
// card #318): only the SDK's known endpoint families under /ingest forward
// upstream — loader assets and the array.js config probe ride the PostHog
// ASSETS host, everything else the ingestion host — and the leg never
// leaks the browser's credentials (only Content-Type, User-Agent and the
// caller's address go on, upstream Set-Cookie is stripped) nor relays unmatched paths.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequestEvent } from '@solidjs/web';
import type { StartRequestEvent } from '@solidjs/vite-plugin';

import { posthogProxy, proxiedPosthogPath } from './posthog-proxy';

type FetchCall = { url: string; init: RequestInit };

/** A fetch stub that records the upstream request and answers canned.
 *  The proxy calls fetch(new Request(...)), so the request details ride
 *  the Request object — read them from there, not init. */
function fetchStub(
  status = 200,
  headers: Record<string, string> = {},
): {
  calls: FetchCall[];
  impl: typeof fetch;
} {
  const calls: FetchCall[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    calls.push({
      url: request?.url ?? String(input),
      init: {
        method: request?.method ?? init?.method,
        headers: request?.headers ?? init?.headers,
      },
    });
    return new Response('upstream-body', { status, headers });
  }) as unknown as typeof fetch;
  return { calls, impl };
}

function event(path: string, init?: RequestInit): StartRequestEvent {
  return createRequestEvent(
    new Request(`https://orbit.test${path}`, init),
  ) as unknown as StartRequestEvent;
}

const DOWNSTREAM = new Response('app-404', { status: 404 });

async function run(path: string, init?: RequestInit, stub?: ReturnType<typeof fetchStub>) {
  const calls = stub?.calls;
  vi.stubGlobal('fetch', stub?.impl ?? fetchStub().impl);
  const next = vi.fn(async () => DOWNSTREAM);
  const response = await posthogProxy(event(path, init), next);
  return { response, next, calls: calls ?? [] };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('proxiedPosthogPath — the endpoint allowlist', () => {
  it("matches the SDK's endpoint families under /ingest", () => {
    expect(proxiedPosthogPath('/ingest/e')).toBe('/e');
    expect(proxiedPosthogPath('/ingest/batch')).toBe('/batch');
    expect(proxiedPosthogPath('/ingest/decide/')).toBe('/decide/');
    expect(proxiedPosthogPath('/ingest/flags')).toBe('/flags');
    expect(proxiedPosthogPath('/ingest/s/')).toBe('/s/');
    expect(proxiedPosthogPath('/ingest/i/v0/')).toBe('/i/v0/');
    expect(proxiedPosthogPath('/ingest/surveys')).toBe('/surveys');
  });

  it('#318: matches the loader assets and the array.js config probe', () => {
    // The SDK requests these WITH the /ingest prefix (api_host includes
    // it), so the check must sit on the rest path — a bare /static/ test
    // on the full pathname never fires for real traffic. (Queries are
    // not part of the pathname; the proxy appends url.search itself.)
    expect(proxiedPosthogPath('/ingest/static/1.456.0/dead-clicks-autocapture.js')).toBe(
      '/static/1.456.0/dead-clicks-autocapture.js',
    );
    expect(proxiedPosthogPath('/ingest/array/phc_test/config')).toBe('/array/phc_test/config');
    expect(proxiedPosthogPath('/ingest/array/phc_test/config/')).toBe('/array/phc_test/config/');
  });

  it('refuses everything else — not a generic relay', () => {
    expect(proxiedPosthogPath('/ingest')).toBeNull();
    expect(proxiedPosthogPath('/ingest/')).toBeNull();
    expect(proxiedPosthogPath('/ingest/unknown')).toBeNull();
    expect(proxiedPosthogPath('/ingest/static')).toBeNull(); // no trailing segment
    expect(proxiedPosthogPath('/other/e')).toBeNull();
    expect(proxiedPosthogPath('/ingestion/e')).toBeNull();
    expect(proxiedPosthogPath('/static/array.js')).toBeNull(); // bare, no /ingest prefix
  });
});

describe('posthogProxy — the static and array legs (#318)', () => {
  it('proxies /ingest/static/<version>/<script>.js to the ASSETS host', async () => {
    const stub = fetchStub(200, { 'content-type': 'application/javascript' });
    const { response, next, calls } = await run(
      '/ingest/static/1.456.0/dead-clicks-autocapture.js',
      undefined,
      stub,
    );
    expect(next).not.toHaveBeenCalled(); // never falls through to the app's 404
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      'https://us-assets.i.posthog.com/static/1.456.0/dead-clicks-autocapture.js',
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get('content-type')).toBe('application/javascript');
  });

  it('proxies /ingest/array/<token>/config to the ASSETS host', async () => {
    const { calls, next } = await run(
      '/ingest/array/phc_token/config',
      undefined,
      fetchStub(200, { 'content-type': 'application/json' }),
    );
    expect(next).not.toHaveBeenCalled();
    expect(calls[0]!.url).toBe('https://us-assets.i.posthog.com/array/phc_token/config');
  });

  it('proxies the event ingest to the ingestion host (unchanged)', async () => {
    const { calls } = await run(
      '/ingest/e',
      { method: 'POST', headers: { 'content-type': 'application/json' } },
      fetchStub(200),
    );
    expect(calls[0]!.url).toBe('https://us.i.posthog.com/e');
  });
});

describe('posthogProxy — the session-safety constraints', () => {
  it('forwards what tells visitors apart — cookies and auth headers die at the leg', async () => {
    const { calls } = await run(
      '/ingest/e',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'browser/1',
          'cf-connecting-ip': '203.0.113.7',
          cookie: 'sb-access-token=secret',
          authorization: 'Bearer sb-jwt',
        },
      },
      fetchStub(200),
    );
    const forwarded = new Headers(calls[0]!.init.headers);
    expect(forwarded.get('content-type')).toBe('application/json');
    expect([...forwarded.keys()].sort()).toEqual(['content-type', 'user-agent', 'x-forwarded-for']);
    expect(forwarded.get('x-forwarded-for')).toBe('203.0.113.7');
    expect(forwarded.get('cookie')).toBeNull();
    expect(forwarded.get('authorization')).toBeNull();
  });

  it('strips upstream Set-Cookie — PostHog never writes cookies on our origin', async () => {
    const stub = fetchStub(200, { 'set-cookie': 'ph_session=trackme' });
    const { response } = await run('/ingest/e', undefined, stub);
    expect(response?.headers.get('set-cookie')).toBeNull();
  });

  it("returns an unmatched /ingest path as the app's own 404", async () => {
    const { response, next } = await run('/ingest/not-an-endpoint');
    expect(next).toHaveBeenCalledTimes(1);
    expect(response?.status).toBe(404);
  });

  it('rate-limits a burst from one address with 429', async () => {
    const stub = fetchStub(200);
    let last: Response | null = null;
    for (let i = 0; i < 601; i += 1) {
      last = (await run(`/ingest/e?i=${i}`, undefined, stub)).response;
    }
    expect(last?.status).toBe(429);
  });
});
