// @vitest-environment node
// The structured server logger (card #122): every 5xx path leaves one
// JSON line with level, request id, route pattern and error code — and
// the request id is echoed on the response (X-Request-Id), so a user
// report and the Workers Logs line share a handle. The raw error
// message never reaches the line: the sanitized name and frame-only
// stack are all it carries.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequestEvent } from '@solidjs/web';
import type { StartRequestEvent } from '@solidjs/vite-plugin';

import { OrbitError } from '../lib/errors/catalogue';
import { requestLogger, serverErrorCodeOf, serverLog } from './logger';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The spy handles, taken once per test: the assertions read them from
// here, not off `console.error`/`console.warn` — only the loggers touch
// the console (no-console has no test exemption), and a mocked sink is
// still the thing being inspected, not a console call.
let errorSpy: ReturnType<typeof vi.fn>;
let warnSpy: ReturnType<typeof vi.fn>;

async function run(path: string, next: () => Promise<Response>): Promise<StartRequestEvent> {
  const event = createRequestEvent(
    new Request(`https://orbit.test${path}`),
  ) as unknown as StartRequestEvent;
  await requestLogger(event, next);
  return event;
}

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('serverLog', () => {
  it('emits one JSON line with level, request id, route, code and extras', () => {
    serverLog('error', {
      request_id: 'req-1',
      route: 'board',
      code: 'ORB_NOT_FOUND',
      fields: { kind: 'server-function' },
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(errorSpy.mock.calls[0]![0] as string);
    expect(line).toMatchObject({
      level: 'error',
      request_id: 'req-1',
      route: 'board',
      code: 'ORB_NOT_FOUND',
      kind: 'server-function',
    });
    expect(typeof line.ts).toBe('string');
  });

  it('defaults absent fields to null', () => {
    serverLog('warn', {});
    const line = JSON.parse(warnSpy.mock.calls[0]![0] as string);
    expect(line).toMatchObject({ level: 'warn', request_id: null, route: null, code: null });
  });
});

describe('serverErrorCodeOf', () => {
  it('prefers the catalogue code, else the sanitized name', () => {
    expect(serverErrorCodeOf(new OrbitError('FORBIDDEN', 'm'))).toBe('FORBIDDEN');
    expect(serverErrorCodeOf(new TypeError('nope'))).toBe('TypeError');
  });
});

describe('requestLogger middleware', () => {
  it('assigns and echoes the request id on every response', async () => {
    const event = await run(
      '/b/1f0e5c3a-0c76-4b8f-9f9e-1a2b3c4d5e6f',
      async () => new Response('ok'),
    );
    const id = event.response.headers.get('X-Request-Id');
    expect(id).toMatch(UUID);
    expect(event.locals.requestId).toBe(id);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('logs a handled 5xx response with the request id and route pattern', async () => {
    const event = await run(
      '/w/1f0e5c3a-0c76-4b8f-9f9e-1a2b3c4d5e6f/members',
      async () => new Response('boom', { status: 502 }),
    );
    const id = event.locals.requestId;
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(errorSpy.mock.calls[0]![0] as string);
    expect(line).toMatchObject({
      level: 'error',
      request_id: id,
      route: 'members', // the pattern — the raw path with its UUID never travels
      code: 'http_502',
      status: 502,
    });
  });

  it('logs a thrown error with the sanitized name + stack and rethrows', async () => {
    const failure = new Error("Couldn't rename card #12 'Fix login' — someone@example.com");
    await expect(
      run('/search', () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const serialized = errorSpy.mock.calls[0]![0] as string;
    expect(JSON.parse(serialized)).toMatchObject({
      level: 'error',
      route: 'search',
      code: 'Error',
      name: 'Error',
    });
    // The message — the user content — never reaches the line.
    expect(serialized).not.toContain('Fix login');
    expect(serialized).not.toContain('someone@example.com');
  });
});
