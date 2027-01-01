/** Pull a human-readable message out of ANY thrown value.
 *
 * Server-function failures don't always reach the browser as `Error`
 * instances — the RPC layer can hand back a reconstructed plain object,
 * and every `cause instanceof Error ? cause.message : 'Something went
 * wrong'` fallback collapsed to the generic exactly when a real reason
 * was sitting on the value (Orbit card #13). This extracts whatever
 * survived the trip — an Error's message, a thrown string, or an
 * object's `message` — and only falls back when there is genuinely
 * nothing to show.
 *
 * Catalogue-aware (card #120): a domain failure travels as the raw
 * 'ORB_<CODE>' handle with the human text in its detail — the handle is
 * for machines, never for the toasts.
 *
 * Offline-aware: a network failure (the shared classifier,
 * lib/errors/network.ts) says so BEFORE anything else — never the fetch
 * layer's raw text, never the caller's generic fallback. A failure the
 * server actually answered keeps its catalogue message. */
import { readOrbitError } from './errors/catalogue';
import { isNetworkFailure, OFFLINE_MESSAGE } from './errors/network';

export const UPDATED_MESSAGE = 'Orbit was updated. Reload the page, then try again.';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export function errorMessage(cause: unknown, fallback = 'Something went wrong'): string {
  if (isNetworkFailure(cause)) return OFFLINE_MESSAGE;
  // The function is gone from the version that answered: this tab is too old.
  if (isRecord(cause) && cause.unknownFunction === true) return UPDATED_MESSAGE;
  const orbit = readOrbitError(cause);
  if (orbit && orbit.message) return orbit.message;
  // The call came back without a reason: a status number tells nobody anything.
  if (isRecord(cause) && String(cause.message).startsWith('Server function call failed')) {
    return fallback;
  }
  if (cause instanceof Error) return cause.message || fallback;
  if (typeof cause === 'string') return cause || fallback;
  if (cause && typeof cause === 'object') {
    const message = (cause as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  return fallback;
}
