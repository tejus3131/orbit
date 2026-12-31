// Client error reporting (card #122): the sanitiser's contract — no
// user content reaches the event (an error whose message carries a card
// title and an email proves it), the stack keeps only safe frame lines,
// and the dedupe/rate-limit keeps a render loop from burning the
// free-tier quota.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { __resetErrorReportingForTests, reportClientError, type ClientErrorSource } from './report';
import { safeErrorName, sanitizeStack } from './sanitize';
import { OrbitError } from './catalogue';
import { setTelemetryRuntimeForTests, type TelemetryRuntime } from '../telemetry';

type Captured = { event: string; properties: Record<string, unknown> };

function fakeRuntime(): { runtime: TelemetryRuntime; captured: Captured[] } {
  const captured: Captured[] = [];
  return {
    captured,
    runtime: {
      identify: () => {},
      reset: () => {},
      setPersonPropertiesForFlags: () => {},
      resetPersonPropertiesForFlags: () => {},
      reloadFeatureFlags: () => {},
      capture: (event, properties) => captured.push({ event, properties: properties ?? {} }),
      register: () => {},
    },
  };
}

beforeEach(() => {
  __resetErrorReportingForTests();
});

afterEach(() => {
  setTelemetryRuntimeForTests(null);
  vi.useRealTimers();
});

/** An error whose every free-text field carries user content: a card
 * title, a quoted rename, an email — the leak the card forbids. */
function leakyError(): Error {
  const error = new Error("Couldn't rename card #12 'Fix login' — notify someone@example.com");
  error.stack = [
    "Error: Couldn't rename card #12 'Fix login' — notify someone@example.com",
    '    at applyOp (https://orbit.test/assets/index-abc123.js:1:2345)',
    '    at writeDraft (https://orbit.test/src/lib/boards.ts?t=1733270000:10:5)',
    '    at swallow someone@example.com (https://orbit.test/assets/chunk.js:2:2)',
  ].join('\n');
  return error;
}

describe('reportClientError — the no-user-content contract', () => {
  it('sends name, code, route pattern, release and error id — never the message, title or email', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    reportClientError({
      source: 'panel',
      panel: 'board',
      route: 'board',
      error: leakyError(),
      errorId: 'the-id-the-user-sees',
    });
    expect(captured).toHaveLength(1);
    const event = captured[0]!;
    // The PostHog $exception shape (the SDK's ErrorTracking format,
    // minus the message — card #122): one entry, type + mechanism +
    // frame stacktrace; the allowlist rides the flat properties.
    expect(event.event).toBe('$exception');
    expect(event.properties).toEqual({
      $exception_list: [
        {
          type: 'Error',
          stacktrace: {
            type: 'raw',
            frames: [
              {
                platform: 'web:javascript',
                function: 'applyOp',
                filename: 'https://orbit.test/assets/index-abc123.js',
                lineno: 1,
                colno: 2345,
                in_app: true,
              },
            ],
          },
          mechanism: { handled: true, type: 'generic', synthetic: false, exception_id: 0 },
        },
      ],
      $exception_level: 'error',
      panel: 'board',
      route: 'board',
      code: 'UNKNOWN',
      error_id: 'the-id-the-user-sees',
      // The build carries no VITE_RELEASE in tests — the 'dev' fallback.
      release: 'dev',
    });
    const serialized = JSON.stringify(event.properties);
    // The message fields PostHog's own $exception events carry are the
    // content carriers — they must not exist on ours at all.
    expect(event.properties.$exception_list).not.toMatchObject([{ value: expect.anything() }]);
    expect(event.properties).not.toHaveProperty('$exception_message');
    expect(serialized).not.toContain('Fix login');
    expect(serialized).not.toContain('someone@example.com');
    expect(serialized).not.toContain("Couldn't rename");
  });

  it('carries the catalogue code and handle for an OrbitError, message excluded', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    reportClientError({
      source: 'panel',
      panel: 'chat',
      route: 'board',
      error: new OrbitError('VALIDATION', 'card title in the message'),
      errorId: 'id-1',
    });
    expect(captured[0]!.properties).toMatchObject({ code: 'VALIDATION' });
    expect(captured[0]!.properties.$exception_list).toMatchObject([{ type: 'ORB_VALIDATION' }]);
    expect(JSON.stringify(captured[0]!.properties)).not.toContain('card title');
  });

  it('reports unhandled rejections as client_error without the reason text', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    reportClientError({
      source: 'rejection',
      route: 'search',
      // A rejected string is the harshest case: the whole value is user
      // content; only the shape may travel.
      error: "board 'Fix login' for someone@example.com",
    });
    expect(captured).toHaveLength(1);
    const event = captured[0]!;
    expect(event.event).toBe('$exception');
    // The unhandled mechanism: handled false, the SDK's rejection type.
    expect(event.properties.$exception_list).toMatchObject([
      { type: 'Unknown', mechanism: { handled: false, type: 'onunhandledrejection' } },
    ]);
    expect(event.properties).toMatchObject({
      source: 'rejection',
      route: 'search',
      code: null,
      error_id: expect.any(String),
      release: 'dev',
    });
    expect(JSON.stringify(event.properties)).not.toContain('Fix login');
    expect(JSON.stringify(event.properties)).not.toContain('someone@example.com');
  });

  it('sends nothing without a runtime (local dev / SSR)', () => {
    expect(() =>
      reportClientError({ source: 'app', route: 'board', error: leakyError() }),
    ).not.toThrow();
  });
});

describe('reportClientError — the quota guards', () => {
  it('dedupes a render loop: one event per signature inside the window', () => {
    vi.useFakeTimers();
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    // A render loop rethrows the same error at the same site, fast.
    for (let i = 0; i < 50; i++) {
      reportClientError({ source: 'panel', panel: 'chat', route: 'board', error: leakyError() });
      vi.advanceTimersByTime(50);
    }
    expect(captured).toHaveLength(1);
  });

  it('re-opens after the window: a later occurrence reports again', () => {
    vi.useFakeTimers();
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    reportClientError({ source: 'window', route: 'board', error: new Error('x') });
    expect(captured).toHaveLength(1);
    vi.advanceTimersByTime(5_001);
    reportClientError({ source: 'window', route: 'board', error: new Error('x') });
    expect(captured).toHaveLength(2);
  });

  it('keeps distinct signatures separate', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    reportClientError({
      source: 'panel',
      panel: 'chat',
      route: 'board',
      error: new TypeError('a'),
    });
    reportClientError({
      source: 'panel',
      panel: 'search',
      route: 'search',
      error: new TypeError('a'),
    });
    expect(captured).toHaveLength(2);
  });

  it('caps reports per load even across distinct signatures', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const sources: ClientErrorSource[] = ['panel', 'route', 'app'];
    // 30 distinct (source, route, name, code) shapes — the cap is the
    // guard of last resort, so it must hold even with no dedupe hit.
    for (let i = 0; i < 30; i++) {
      reportClientError({
        source: sources[i % 3]!,
        route: `route-${i}`,
        error: new Error(`distinct-${i}`),
      });
    }
    expect(captured).toHaveLength(20);
  });
});

describe('the sanitiser primitives', () => {
  it('safeErrorName keeps identifiers and rejects everything else', () => {
    expect(safeErrorName(new TypeError('x'))).toBe('TypeError');
    expect(safeErrorName(new OrbitError('NOT_FOUND', 'm'))).toBe('ORB_NOT_FOUND');
    // The wire shape: a plain object with name/message only.
    expect(safeErrorName({ name: 'ORB_FORBIDDEN', message: 'm' })).toBe('ORB_FORBIDDEN');
    expect(safeErrorName({ name: 'someone@example.com', message: 'm' })).toBe('Unknown');
    expect(safeErrorName({ name: 'user typed this', message: 'm' })).toBe('Unknown');
    expect(safeErrorName('a rejected string')).toBe('Unknown');
    expect(safeErrorName(null)).toBe('Unknown');
  });

  it('sanitizeStack keeps only safe frame lines, capped', () => {
    const long = Array.from(
      { length: 30 },
      (_, i) => `    at f${i} (https://orbit.test/a.js:1:${i})`,
    );
    const cleaned = sanitizeStack(`Error: user title\n${long.join('\n')}`);
    expect(cleaned).not.toBeNull();
    expect(cleaned!.split('\n')).toHaveLength(10);
    expect(sanitizeStack(undefined)).toBeNull();
    expect(sanitizeStack('Error: only a message line')).toBeNull();
    expect(sanitizeStack('Error: m\n    at f (https://x/a.js?token=1:1:1)')).toBeNull();
    // A message line that merely starts with "at", and a frame naming a
    // page with ids in it, never travel.
    expect(sanitizeStack('Error: meet\n  at lunch with the Acme card')).toBeNull();
    expect(
      sanitizeStack('Error: m\n    at https://x/b/5eed0000-0000-4000-8003-00000000000a:12:3'),
    ).toBeNull();
  });
});
