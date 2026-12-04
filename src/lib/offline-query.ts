// The offline foundation's read-through wrapper (#254): network first,
// saved copy on a transport failure, and the server's answer — including
// a positive "no session" — always wins and updates (or clears) the
// saved copy. Only an unanswered request falls back; an answered
// refusal is the truth. This is the ONE place that decides, so later
// work wraps more reads by routing them through here (the documented
// API is offlineRead + the shell hold).
//
// The offline contract this implements (docs/product/features/offline-
// and-pwa.md): offline, the whole app stays usable on saved data; an
// unanswered getMe must not sign the user out, and a server "no
// session" must. While a sign-out is PENDING (it started offline), no
// wrapped read touches the network at all — each answers with its
// `signedOut` stand-in, the same shape the server answers with, so the
// signed-out UI renders without a single session-dependent request.
import { getRequestEvent, isServer } from '@solidjs/web';

import { isNetworkFailure } from './errors/network';
import {
  IDENTITY_KEY,
  pendingSignOut,
  rememberIdentity,
  savedGet,
  savedPut,
} from './offline-identity';

/** The header scripts/emit-sw.mjs stamps its shell render with: the
 *  offline shell document must carry no session state, so the wrapped
 *  reads the render touches never answer — they hold, the stream
 *  flushes the neutral loading shell, and the client renders from
 *  saved data. Server-only, and only meaningful to the build's own
 *  render (a client sending it merely parks its own request). */
const SHELL_HEADER = 'x-orb-offline-shell';

/**
 * The shell render's hold: a promise that never settles, or null when
 * this is a normal request. Call it first inside the wrapped server
 * reads the shell render invokes (`getMe`, `getMyWorkspaces`,
 * `getFlagSnapshot`): under `renderMode: 'stream'` a pending query
 * holds the boundary, the shell flushes as a neutral loading state,
 * and emit-sw cancels the stream before any session-dependent value or
 * markup is written. Never call this outside a server function.
 */
export function shellRenderHold(): Promise<never> | null {
  if (!isServer) return null;
  if (getRequestEvent()?.request.headers.get(SHELL_HEADER) !== '1') return null;
  // Deliberately never settles: the emit-sw reader cancels the stream
  // on idle, so this is not a leak — it is the hold that keeps session
  // state out of the precached document.
  return new Promise<never>(() => undefined);
}

/**
 * Wrap one server read with the offline contract. `key` names the
 * saved copy (the identity read uses the fixed `me` key and maintains
 * the identity record with it); `signedOut` is the server's own
 * no-session answer for this read — while a sign-out is pending it is
 * answered locally, no request at all.
 *
 *   network first  → the server's answer (any answer) is returned and
 *                    saved (null clears the copy)
 *   transport fail → the saved copy when one exists, else the failure
 *                    propagates (the offline status page — the honest
 *                    face when nothing was ever saved)
 *   pending sign-out → `signedOut`, locally, without the network
 *
 * On the server (SSR) this is a plain pass-through: saved copies are a
 * browser concern, and the SSR answer reaches the client through the
 * router's own serialization.
 */
export function offlineRead<T>(key: string, fetcher: () => Promise<T>, signedOut: T): Promise<T> {
  if (isServer) return fetcher();
  return (async () => {
    if (pendingSignOut()) return signedOut;
    let value: T;
    try {
      value = await fetcher();
    } catch (error) {
      // Only an unanswered request falls back — a server answer (a
      // catalogue raise, a status, "no session") is never "offline".
      if (!isNetworkFailure(error)) throw error;
      const saved = await savedGet<T>(key);
      if (saved !== null) return saved;
      throw error;
    }
    // The identity read maintains the identity record itself (it IS the
    // record); every other key is a namespaced copy.
    if (key === IDENTITY_KEY) {
      await rememberIdentity(value as { id: string } | null);
    } else {
      await savedPut(key, value);
    }
    return value;
  })();
}
