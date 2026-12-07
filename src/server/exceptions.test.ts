// The server $exception forward (card #122): the same request id stamps
// the Workers Logs line and the PostHog event, the event carries the
// client reporter's sanitized shape (no message, frame-only stack), and
// a missing/failed PostHog is swallowed — telemetry never breaks a
// failing request.
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  forwardServerException,
  serverExceptionProperties,
  type ServerExceptionContext,
} from './exceptions';

type FetchCall = { url: string; init: RequestInit };

function fetchStub(status = 200): { calls: FetchCall[]; impl: typeof fetch } {
  const calls: FetchCall[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response('{"status":"Ok"}', { status });
  }) as unknown as typeof fetch;
  return { calls, impl };
}

const base: ServerExceptionContext = {
  request_id: 'req-123',
  route: 'board',
  code: 'ORB_NOT_FOUND',
  name: 'ORB_NOT_FOUND',
  stack: '    at raise (https://orbit.test/assets/index-abc.js:1:2345)',
};

afterEach(() => {
  delete process.env.POSTHOG_HOST;
  delete process.env.POSTHOG_KEY;
  vi.restoreAllMocks();
});

describe('serverExceptionProperties — the sanitized $exception shape', () => {
  it('stamps the request id as the error id and parses the safe frames', () => {
    const properties = serverExceptionProperties(base);
    expect(properties.$exception_list).toMatchObject([
      {
        type: 'ORB_NOT_FOUND',
        stacktrace: {
          type: 'raw',
          frames: [
            {
              function: 'raise',
              filename: 'https://orbit.test/assets/index-abc.js',
              lineno: 1,
              colno: 2345,
            },
          ],
        },
        mechanism: { handled: true, type: 'generic', synthetic: false, exception_id: 0 },
      },
    ]);
    expect(properties.$exception_level).toBe('error');
    expect(properties.error_id).toBe('req-123');
    expect(properties.request_id).toBe('req-123');
    expect(properties.route).toBe('board');
    expect(properties.code).toBe('ORB_NOT_FOUND');
  });

  it('carries no message field — the list entry has no value', () => {
    const properties = serverExceptionProperties({
      ...base,
      name: 'Error',
      stack: null,
    });
    expect(properties.$exception_list).not.toMatchObject([{ value: expect.anything() }]);
    expect(properties).not.toHaveProperty('$exception_message');
  });

  it('falls back to the code as the type when no error object logged (the 5xx response leg)', () => {
    const properties = serverExceptionProperties({
      request_id: 'req-9',
      route: 'other',
      code: 'http_500',
      fields: { status: 500 },
    });
    expect(properties.$exception_list).toMatchObject([{ type: 'http_500' }]);
    expect(properties.status).toBe(500);
  });
});

describe('forwardServerException — fire-and-forget to /batch', () => {
  it('POSTs one $exception event to the configured host with the token as api_key', () => {
    process.env.POSTHOG_HOST = 'https://us.i.posthog.com/';
    process.env.POSTHOG_KEY = 'phc_test_publishable_token';
    const { calls, impl } = fetchStub();
    expect(() => forwardServerException(base, { fetchImpl: impl })).not.toThrow();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://us.i.posthog.com/batch/');
    const body = JSON.parse(calls[0]!.init.body as string) as {
      api_key: string;
      batch: Array<{ event: string; distinct_id: string; properties: Record<string, unknown> }>;
    };
    expect(body.api_key).toBe('phc_test_publishable_token');
    expect(body.batch).toHaveLength(1);
    expect(body.batch[0]!.event).toBe('$exception');
    // A fixed synthetic identity — the request id carries correlation.
    expect(body.batch[0]!.distinct_id).toBe('orbit-server');
    expect(body.batch[0]!.properties.error_id).toBe('req-123');
  });

  it('sends nothing without PostHog env (local dev / unconfigured deployment)', () => {
    const { calls, impl } = fetchStub();
    forwardServerException(base, { fetchImpl: impl });
    expect(calls).toHaveLength(0);
  });

  it('swallows a rejected fetch and a non-OK response', async () => {
    process.env.POSTHOG_HOST = 'https://us.i.posthog.com';
    process.env.POSTHOG_KEY = 'phc_test_publishable_token';
    const failing = (async () => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
    expect(() => forwardServerException(base, { fetchImpl: failing })).not.toThrow();
    const http500 = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch;
    expect(() => forwardServerException(base, { fetchImpl: http500 })).not.toThrow();
    // Let both detached tasks settle — no unhandled rejection may escape.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
