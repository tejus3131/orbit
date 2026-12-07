// The logger's contract (card #140): one JSON line per call at the
// right console method, fields and the sanitized error name on the
// line, message text never, and debug gated off outside dev — the
// import.meta.env.DEV gate the telemetry sink uses, stubbed here.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { logDebug, logError, logWarn } from './logger';

type ConsoleLine = ReturnType<typeof vi.spyOn>;

const silence = (method: 'log' | 'warn' | 'error'): ConsoleLine =>
  vi.spyOn(console, method).mockImplementation(() => {});

const firstLine = (spy: ConsoleLine): Record<string, unknown> =>
  JSON.parse(spy.mock.calls[0]![0] as string);

describe('logger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('lands warn and error at their console methods as one JSON line', () => {
    const warn = silence('warn');
    const error = silence('error');

    logWarn('perf', 'slow_read', { read: 'board snapshot', ms: 640 });
    logError('pushToUsers', 'push_failed', new TypeError('request failed'));

    expect(warn).toHaveBeenCalledTimes(1);
    expect(firstLine(warn)).toMatchObject({
      level: 'warn',
      scope: 'perf',
      reason: 'slow_read',
      read: 'board snapshot',
      ms: 640,
    });
    expect(error).toHaveBeenCalledTimes(1);
    expect(firstLine(error)).toMatchObject({
      level: 'error',
      scope: 'pushToUsers',
      reason: 'push_failed',
      error_name: 'TypeError',
    });
  });

  it('never carries an error message — the sanitized name is the diagnosis handle', () => {
    const error = silence('error');

    logError('pushToUsers', 'push_failed', new Error('the invite for teal@example.com bounced'));

    const text = error.mock.calls[0]![0] as string;
    expect(text).not.toContain('the invite for');
    expect(text).not.toContain('teal@example.com');
    expect(firstLine(error).error_name).toBe('Error');
  });

  it('keeps a non-Error failure to its vetted fields', () => {
    const error = silence('error');

    logError('recapTokensForUsers', 'no_valid_session_skipping');

    expect(firstLine(error)).toMatchObject({ reason: 'no_valid_session_skipping' });
    expect(firstLine(error)).not.toHaveProperty('error_name');
  });

  it('silences debug outside dev — production never emits the trace lines', () => {
    const debug = silence('log');

    vi.stubEnv('DEV', false);
    logDebug('boardStream', 'resnapshot', { board: 'a1b2c3d4' });
    expect(debug).not.toHaveBeenCalled();

    vi.stubEnv('DEV', true);
    logDebug('boardStream', 'resnapshot', { board: 'a1b2c3d4' });
    expect(debug).toHaveBeenCalledTimes(1);
    expect(firstLine(debug)).toMatchObject({
      level: 'debug',
      scope: 'boardStream',
      reason: 'resnapshot',
      board: 'a1b2c3d4',
    });
  });
});
