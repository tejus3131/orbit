// #145's classification and schedule, pinned: which failures may
// re-send, which must fail at once, and the shape of the wait.
import { describe, expect, it } from 'vitest';

import { OrbitError } from './errors/catalogue';
import { AuthRequiredError } from './auth-required';
import {
  backoffDelayMs,
  classifyFailure,
  RETRY_BASE_MS,
  RETRY_CAP_MS,
  retryAfterMsOf,
} from './retry-policy';
import { isIdempotentBoardOp, type BoardOpPayload } from './board-ops';

describe('failure classification (#145)', () => {
  it('a catalogue refusal the retry flag clears (RATE_LIMITED) is retryable', () => {
    const error = new OrbitError('RATE_LIMITED', 'slow down');
    expect(classifyFailure(error)).toEqual({ retryable: true });
  });

  it('every other catalogue code is terminal — the server said no', () => {
    for (const code of [
      'FORBIDDEN',
      'VALIDATION',
      'NOT_FOUND',
      'CONFLICT',
      'PRECONDITION',
    ] as const) {
      expect(classifyFailure(new OrbitError(code, 'no'))).toEqual({ retryable: false });
    }
    // The wire shape carries the handle in `name` only.
    expect(classifyFailure({ name: 'ORB_FORBIDDEN', message: 'no' })).toEqual({ retryable: false });
  });

  it('a network blip — the fetch failed, no code — is retryable', () => {
    for (const message of [
      'Failed to fetch',
      'fetch failed',
      'Load failed',
      'NetworkError when attempting to fetch resource',
      'internet connection dropped',
      'you are offline',
    ]) {
      expect(classifyFailure(new TypeError(message))).toEqual({ retryable: true });
    }
  });

  it('a 5xx answer is retryable when the status traveled', () => {
    expect(classifyFailure({ status: 502 })).toEqual({ retryable: true });
    expect(classifyFailure({ statusCode: 503, message: 'unavailable' })).toEqual({
      retryable: true,
    });
    // 4xx without a catalogue code is not the retry class.
    expect(classifyFailure({ status: 404 })).toEqual({ retryable: false });
  });

  it('a deterministic non-catalogue error never spins on the schedule', () => {
    expect(classifyFailure(new Error('relation "cards" does not exist'))).toEqual({
      retryable: false,
    });
    expect(classifyFailure(new Error('Timed out'))).toEqual({ retryable: false });
  });

  it('a RATE_LIMITED raise carries the server’s own window in its detail', () => {
    const error = new OrbitError('RATE_LIMITED', 'slow down', {
      code: 'RATE_LIMITED',
      message: 'slow down',
      retry_after_ms: 5_000,
    });
    expect(classifyFailure(error)).toEqual({ retryable: true, retryAfterMs: 5_000 });
    // The wrapped-error spelling, and absence.
    expect(retryAfterMsOf({ retryAfterMs: 2_500 })).toBe(2_500);
    expect(retryAfterMsOf(new OrbitError('RATE_LIMITED', 'slow down'))).toBeUndefined();
    expect(retryAfterMsOf('not an error')).toBeUndefined();
  });
});

describe('an expired session is terminal — offline never is (#251)', () => {
  it('the auth refusal is terminal whatever envelope carried it home', () => {
    // The fresh instance…
    expect(classifyFailure(new AuthRequiredError())).toEqual({ retryable: false });
    // …and the wire shape: the RPC answers every thrown server error
    // with a 500, so a refused session arrives as a 500-status error
    // whose message is the signal. Without the auth branch this
    // classified as a 5xx blip — the forever-"Syncing" bug.
    expect(
      classifyFailure({ name: 'AuthRequiredError', message: 'Sign in first', status: 500 }),
    ).toEqual({ retryable: false });
    expect(classifyFailure({ code: 'AUTH_REQUIRED', message: 'Sign in first' })).toEqual({
      retryable: false,
    });
  });

  it('the offline classes stay retryable — offline is not signed out', () => {
    // A network failure (a request timeout surfaces the same way in
    // every browser's fetch)…
    expect(classifyFailure(new TypeError('Failed to fetch'))).toEqual({ retryable: true });
    expect(classifyFailure(new TypeError('Load failed'))).toEqual({ retryable: true });
    // …a request torn down mid-flight (abort)…
    expect(classifyFailure(new DOMException('The operation was aborted', 'AbortError'))).toEqual({
      retryable: true,
    });
    // …and a 5xx answer, including the sanitized envelope the wire
    // gives a server function whose auth ask never got through.
    expect(classifyFailure({ status: 503 })).toEqual({ retryable: true });
    expect(classifyFailure({ message: 'Internal Server Error', status: 500 })).toEqual({
      retryable: true,
    });
  });
});

describe('the backoff schedule (#145)', () => {
  it('doubles from 1s and caps at 60s', () => {
    const noJitter = () => 0;
    expect(backoffDelayMs(1, noJitter)).toBe(RETRY_BASE_MS / 2); // [slot/2, slot)
    expect(backoffDelayMs(2, noJitter)).toBe(RETRY_BASE_MS);
    expect(backoffDelayMs(3, noJitter)).toBe(2 * RETRY_BASE_MS);
    expect(backoffDelayMs(6, noJitter)).toBe(16 * RETRY_BASE_MS);
    // The 7th attempt’s slot (64s) is past the cap: the wait stays 60s.
    expect(backoffDelayMs(7, noJitter)).toBe(RETRY_CAP_MS / 2);
    expect(backoffDelayMs(20, noJitter)).toBe(RETRY_CAP_MS / 2); // capped
  });

  it('jitter keeps the wait inside the slot: at least half, less than the slot', () => {
    const alwaysMax = () => 0.999_999;
    expect(backoffDelayMs(1, alwaysMax)).toBeLessThan(RETRY_BASE_MS);
    const alwaysMid = () => 0.5;
    expect(backoffDelayMs(1, alwaysMid)).toBe(750);
    // Attempts never shorten below half the slot, whatever the input.
    expect(backoffDelayMs(0, alwaysMax)).toBeLessThan(RETRY_BASE_MS);
    expect(backoffDelayMs(1.7, alwaysMax)).toBeLessThan(RETRY_BASE_MS);
  });
});

describe('which writes may auto-retry (#145)', () => {
  it('only ops a replay can never duplicate are idempotent', () => {
    const idempotent: BoardOpPayload['kind'][] = [
      'create-card',
      // The server answers a replayed create with the row it already made
      // and a replayed list delete with "already gone" (0114).
      'create-list',
      'comment-created',
      'delete-list',
      'move-card',
      'update-card',
      'resolve-card',
      'update-list',
      'update-board',
    ];
    const not: BoardOpPayload['kind'][] = ['delete-card'];
    for (const kind of idempotent) {
      expect(isIdempotentBoardOp({ kind } as BoardOpPayload), kind).toBe(true);
    }
    for (const kind of not) {
      expect(isIdempotentBoardOp({ kind } as BoardOpPayload), kind).toBe(false);
    }
  });
});
