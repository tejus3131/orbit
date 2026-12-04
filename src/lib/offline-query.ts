// The offline foundation's read-through wrapper (#254): network first,
// saved copy on a transport failure, and the server's answer — including
// a positive "no session" — always wins and updates (or clears) the
// saved copy. Only an unanswered request falls back; an answered
// refusal is the truth. This is the ONE place that decides, so later
// work wraps more reads by routing them through here (the documented
// API is offlineQuery — the query-declaring wrapper — plus offlineRead
// for reads the router does not own, and the shell hold).
//
// The offline contract this implements (docs/product/features/offline-
// and-pwa.md): offline, the whole app stays usable on saved data; an
// unanswered getMe must not sign the user out, and a server "no
// session" must. While a sign-out is PENDING (it started offline), no
// wrapped read touches the network at all — each answers with its
// `signedOut` stand-in, the same shape the server answers with, so the
// signed-out UI renders without a single session-dependent request.
import { query } from '@solidjs/router';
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
 * True for the offline shell document: on the server while emit-sw
 * renders it, on the client while the page being hydrated is it. One
 * document answers every app route offline, so it must carry no route
 * content: hydrating `/profile` over the markup of `/` paints the wrong
 * page. App renders the route only after hydration when this is true.
 */
export function isShellDocument(): boolean {
  if (isServer) return getRequestEvent()?.request.headers.get(SHELL_HEADER) === '1';
  return document.body?.hasAttribute('data-orb-shell') ?? false;
}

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
    await save(key, value);
    return value;
  })();
}

/** The identity read maintains the identity record itself (it IS the
 *  record); every other key is a namespaced copy. */
function save(key: string, value: unknown): Promise<void> {
  return key === IDENTITY_KEY
    ? rememberIdentity(value as { id: string } | null)
    : savedPut(key, value);
}

type OfflineQuery<A extends unknown[], T> = ((...args: A) => Promise<T>) & {
  key: string;
  keyFor: (...args: A) => string;
};

/** The last answer kept per key, so a re-read of the router's cache does
 *  not rewrite the store. */
const kept = new Map<string, unknown>();

/**
 * `query()` plus the offline contract — the way to declare a wrapped read.
 *
 * Wrapping the fetcher alone is not enough: a normal page load renders on
 * the server and hydrates from the serialized answer, so the client never
 * calls the fetcher and nothing would be saved. This also saves whatever
 * the query hands its caller, hydrated or fetched.
 *
 * `read` must be the server function declared with `GET`: the router only
 * does that itself for a server function passed to it directly.
 */
export function offlineQuery<A extends unknown[], T>(
  name: string,
  savedKey: (...args: A) => string,
  read: (...args: A) => Promise<T>,
  signedOut: T,
): OfflineQuery<A, T> {
  // The router's own type is conditional on the argument list and does
  // not resolve for a generic one.
  const base = query(
    (...args: A) => offlineRead(savedKey(...args), () => read(...args), signedOut),
    name,
  ) as unknown as OfflineQuery<A, T>;
  if (isServer) return base;
  const keeping = (...args: A) => {
    const result = base(...args);
    const key = savedKey(...args);
    // `.then` on the router's own promise: during hydration the global
    // Promise is a stand-in that never settles.
    void result.then(
      (value) => {
        if (pendingSignOut() || (kept.has(key) && kept.get(key) === value)) return;
        kept.set(key, value);
        return save(key, value);
      },
      () => undefined,
    );
    return result;
  };
  return Object.assign(keeping, { key: base.key, keyFor: base.keyFor });
}
