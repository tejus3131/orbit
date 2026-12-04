// Per-op failure classification and the retry backoff (#145). A failed
// send is not one kind of thing: a network blip is transient, a 429
// clears on its own, and a 403 or a validation error will fail the
// same way every time. The catalogue's `retryable` flag (#120) decides
// the codes; transport (the server never answered) and 5xx (the server
// answered "not me") decide the rest. Only a RETRYABLE failure of an
// IDEMPOTENT write auto-retries (the engine's gate) — replaying a
// non-idempotent op after an ambiguous failure (the request may have
// landed; only the answer was lost) can duplicate the write.
//
// Backoff: 1s, 2s, 4s … capped at 60s, with equal jitter (the wait is
// at least half the schedule slot and at most the slot) so concurrent
// clients spread instead of stampeding. A RATE_LIMITED refusal may
// carry the server's own window (Retry-After) in the raise's DETAIL
// (`retry_after_ms`) — the engine floors the wait at it.
import { isRetryableCode, readOrbitError } from './errors/catalogue';
import { isAuthRequired } from './auth-required';

/** The backoff schedule's first slot (attempt 1): 1s. */
export const RETRY_BASE_MS = 1_000;
/** The backoff schedule's ceiling: a persistent blip retries at most
 *  once a minute, forever — a pending op is never "failed" for the
 *  network's sake (the persisted queue holds edits the same way). */
export const RETRY_CAP_MS = 60_000;

/** What a failure is, to the retry machinery. */
export type FailureVerdict = {
  /** True when waiting and re-sending can help. */
  retryable: boolean;
  /** The server's own minimum wait (a RATE_LIMITED raise's
   *  `retry_after_ms`), when it traveled. */
  retryAfterMs?: number;
};

/** The transport signatures a rejected fetch leaves in the browser:
 *  no server answered (or the request was torn down mid-flight, the
 *  answer unknowable — an abort), so no catalogue code exists either. */
const NETWORK_MESSAGE = [
  'failed to fetch',
  'fetch failed',
  'load failed',
  'network',
  'internet connection',
  'offline',
  'aborted',
];

/** A rejected send that never got a real server answer (the fetch
 *  itself failed — the network blip this card exists for). */
function isNetworkError(error: unknown): boolean {
  const message = `${(error as { message?: unknown })?.message ?? ''}`.toLowerCase();
  return NETWORK_MESSAGE.some((needle) => message.includes(needle));
}

/** An infrastructure failure the server raised without a catalogue
 *  code (a 5xx answer): retryable — the request is fine, the moment
 *  is not. Read off the status supabase-js and fetch wrappers expose,
 *  when they expose one. */
function isServerError(error: unknown): boolean {
  const status =
    (error as { status?: unknown })?.status ?? (error as { statusCode?: unknown })?.statusCode;
  return typeof status === 'number' && status >= 500 && status <= 599;
}

/** The server's own retry window when it traveled: an OrbitError's
 *  DETAIL may carry `retry_after_ms` (the raise site's Retry-After),
 *  and a wrapped error may carry it as a property. Milliseconds. */
export function retryAfterMsOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const direct = (error as { retryAfterMs?: unknown }).retryAfterMs;
  if (typeof direct === 'number' && Number.isFinite(direct) && direct >= 0) return direct;
  const detail = readOrbitError(error)?.detail as Record<string, unknown> | null;
  const fromDetail = detail?.retry_after_ms ?? detail?.retryAfterMs;
  if (typeof fromDetail === 'number' && Number.isFinite(fromDetail) && fromDetail >= 0) {
    return fromDetail;
  }
  return undefined;
}

/** Classify a failed send. A catalogue code is the server SAYING no:
 *  only the retryable ones (the rate limit — it clears on its own)
 *  wait and re-send; the rest are terminal and fail the op at once.
 *  Without a code, transport and 5xx answers are the transient class;
 *  anything else (a raw DB error, a bug) is terminal — a deterministic
 *  failure must not spin on the backoff schedule. */
export function classifyFailure(error: unknown): FailureVerdict {
  // #251 — an expired session is terminal even though the wire wraps
  // every thrown server error in a 500 envelope: without this branch,
  // isServerError below called a session the server positively refused
  // "retryable", and an idempotent write re-sent on the backoff schedule
  // forever — "Syncing…" that never lands and never reaches the tray.
  // isAuthRequired matches only the safe-marked class and its exact
  // message, so the transient classes (network, timeout, abort, 5xx)
  // never land here: being offline is not being signed out.
  if (isAuthRequired(error)) return { retryable: false };
  const info = readOrbitError(error);
  if (info) {
    if (!info.retryable) return { retryable: false };
    const retryAfterMs = retryAfterMsOf(error);
    return { retryable: true, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
  }
  if (isServerError(error)) return { retryable: true };
  return { retryable: isNetworkError(error) };
}

/** The wait before attempt N: the doubling schedule (1s, 2s, 4s …)
 *  capped at RETRY_CAP_MS, jittered with the equal-jitter shape — the
 *  wait lands in [slot/2, slot), so a fleet of clients that failed
 *  together re-sends spread over the slot instead of on the same tick. */
export function backoffDelayMs(attempt: number, random: () => number = Math.random): number {
  const exponent = Math.max(0, Math.floor(attempt) - 1);
  const slot = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** exponent);
  const half = slot / 2;
  return Math.floor(half + random() * half);
}
