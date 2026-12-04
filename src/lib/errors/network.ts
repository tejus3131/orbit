// One classifier decides "this failure is the network's" — the shared
// verdict every surface asks before it says anything else. A request
// that never reached a server answer is reported as offline, never as a
// sign-out, a crash, or the fetch layer's raw error text (the offline
// contract, docs/product/features/offline-and-pwa.md).
//
// What counts — and nothing else:
//   * the browser says the device has no network (offline-state's first
//     signal; the combined verdict is consulted too because the event
//     can lag the failure by a tick);
//   * a rejected fetch — the TypeError every engine mints when the
//     request never left ("Failed to fetch" / "Load failed" / …);
//   * a failed dynamic import — a route chunk the network never
//     delivered ("dynamically imported module" across engines);
//   * a request-level timeout (AbortError / TimeoutError DOMExceptions).
// What NEVER counts: a server ANSWER. A catalogue raise, the no-session
// signal, or any 4xx/5xx status the server chose is the server talking —
// calling it offline would hide a real refusal behind a network excuse.
import { isServer } from '@solidjs/web';

import { isAuthRequired } from '../auth-required';
import { connectivity, isOnline } from '../offline-state';
import { readOrbitError } from './catalogue';

/** The one sentence every offline failure shows (docs/standards/errors.md
 *  — literal copy, never a provider or runtime message). */
export const OFFLINE_MESSAGE = "You're offline";

/** The signatures a rejected fetch or import leaves behind, lowercased:
 *  Chrome's "Failed to fetch", Safari's "Load failed", undici's "fetch
 *  failed", Firefox's "NetworkError when attempting to fetch resource",
 *  supabase-js's own transport text, the dynamic-import spellings of a
 *  route chunk the network never delivered, and a request torn down
 *  mid-flight (#251's abort — the answer is unknowable, so it is the
 *  network's word, not the server's). Bare 'network' stays from the
 *  retry/outbox lists this classifier unifies — a server ANSWER never
 *  reaches this list (isServerAnswer below), so the needle only ever
 *  judges failures with no real reply. */
const TRANSPORT_MESSAGE = [
  'failed to fetch',
  'fetch failed',
  'load failed',
  'network',
  'internet connection',
  'offline',
  'aborted',
  'dynamically imported module',
  'importing a module script failed',
];

/** True when the failure's own SHAPE says transport — message needles
 *  and the timeout DOMExceptions, no connectivity read. Server-safe. */
function isTransportShape(cause: unknown): boolean {
  if (cause && typeof cause === 'object') {
    const { name } = cause as { name?: unknown };
    // The timeout DOMExceptions, and supabase auth-js's fetch wrapper
    // (AuthRetryableFetchError) — the name survives where the browser's
    // message wording may not be one of the needles below.
    if (name === 'AbortError' || name === 'TimeoutError') return true;
    if (name === 'AuthRetryableFetchError') return true;
  }
  const message = `${(cause as { message?: unknown })?.message ?? ''}`.toLowerCase();
  return TRANSPORT_MESSAGE.some((needle) => message.includes(needle));
}

/** True when the value is the server ANSWERING — a catalogue raise, the
 *  no-session signal, or any response status it chose (4xx/5xx included:
 *  a real refusal is never "offline"). Production sanitises server
 *  functions to {name, message}, so a status survives only on shapes
 *  that carry it (supabase-js errors, fetch Response wrappers). */
function isServerAnswer(cause: unknown): boolean {
  if (readOrbitError(cause)) return true;
  if (isAuthRequired(cause)) return true;
  const status = (cause as { status?: unknown })?.status;
  return typeof status === 'number' && status > 0;
}

/** The shared verdict: did this failure happen because there is no
 *  network? Every surface that reports offline asks this — never its
 *  own message matching. */
export function isNetworkFailure(cause: unknown): boolean {
  // "You're offline" is a statement about the visitor's device. A fetch
  // that fails while the server renders is the server's own outage: it
  // keeps its error page and its 5xx status.
  if (isServer) return false;
  if (isServerAnswer(cause)) return false;
  // The device's own verdict is decisive: with the browser reporting no
  // network, no request reached a server, whatever the failure's shape.
  if (!isOnline() || connectivity() === 'offline') return true;
  return isTransportShape(cause);
}

/** The shape-only half, for callers that fold in their OWN connectivity
 *  reading — the outbox parks on `degraded` too (lie-fi, not offline),
 *  so it must not double-ask the tracker. */
export function isTransportFailure(cause: unknown): boolean {
  if (isServerAnswer(cause)) return false;
  return isTransportShape(cause);
}
