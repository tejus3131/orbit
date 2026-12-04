// The offline foundation's read-through wrapper (#254): network first,
// saved copy on a transport failure, and the server's answer — including
// a positive "no session" — always wins and updates (or clears) the
// saved copy. Only an unanswered request falls back; an answered
// refusal is the truth. A request still unanswered after the lie-fi
// budget (#148, 3 s) counts as unanswered too — a hanging network
// paints the saved copy instead of the loading shell. This is the ONE
// place that decides, so later work wraps more reads by routing them
// through here (the documented API is offlineQuery — the
// query-declaring wrapper — plus offlineRead for reads the router
// does not own, and the shell hold).
//
// The offline contract this implements (docs/product/features/offline-
// and-pwa.md): offline, the whole app stays usable on saved data; an
// unanswered getMe must not sign the user out, and a server "no
// session" must. While a sign-out is PENDING (it started offline), no
// wrapped read touches the network at all — each answers with its
// `signedOut` stand-in, the same shape the server answers with, so the
// signed-out UI renders without a single session-dependent request.
import { query, revalidate } from '@solidjs/router';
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
export function offlineRead<T>(
  key: string,
  fetcher: () => Promise<T>,
  signedOut: T,
  onLateChange?: () => void,
): Promise<T> {
  if (isServer) return fetcher();
  return (async () => {
    if (pendingSignOut()) return signedOut;
    // The answer that arrived after the budget, handed to the re-read it
    // asked for: no second request, so a slow network cannot loop.
    const arrived = late.get(key);
    if (arrived) {
      late.delete(key);
      if (Date.now() - arrived.at < LATE_ANSWER_MS) return arrived.value as T;
    }
    let value: T;
    try {
      value = await readWithBudget(key, fetcher, onLateChange);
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

/** #148 — the lie-fi read budget: a request still unanswered after
 *  this long gives way to the saved copy, the same 3 s the service
 *  worker's navigation budget (src/sw.ts) and the heartbeat's probe
 *  (lib/offline-state.ts) allow the network. Without it a hanging
 *  fetch never rejects, so the offline contract's fallback never arms
 *  and a lie-fi reload paints the loading shell forever — the exact
 *  gap the navigation budget closes one layer up. */
const READ_BUDGET_MS = 3_000;

/** Late answers waiting for the re-read that shows them. */
const late = new Map<string, { value: unknown; at: number }>();
const LATE_ANSWER_MS = 5_000;

/**
 * The read with its lie-fi budget (#148). The network keeps its
 * first-word rights — any answer inside the budget wins, is returned,
 * and is saved, exactly as before. A request still unanswered after
 * READ_BUDGET_MS resolves with the saved copy instead. The request is
 * not abandoned: whatever the server says later is saved, and when it
 * differs from what the screen was given, `onLateChange` asks for a
 * re-read — the server still has the last word, "no session" included.
 * Only when a copy exists: with nothing saved the read keeps waiting on
 * the network, so a cold device on a slow network never trades its
 * server answer for the offline page.
 */
function readWithBudget<T>(
  key: string,
  fetcher: () => Promise<T>,
  onLateChange?: () => void,
): Promise<T> {
  const request = fetcher();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const savedCopy = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      void savedGet<T>(key).then((saved) => {
        if (saved === null) return;
        resolve(saved);
        request.then(
          async (value) => {
            if (pendingSignOut() || JSON.stringify(value) === JSON.stringify(saved)) return;
            await save(key, value);
            late.set(key, { value, at: Date.now() });
            onLateChange?.();
          },
          // A late failure changes nothing: the saved copy stands.
          () => undefined,
        );
      });
    }, READ_BUDGET_MS);
  });
  return Promise.race([request, savedCopy]).finally(() => clearTimeout(timer));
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
  const base: OfflineQuery<A, T> = query(
    (...args: A) =>
      offlineRead(
        savedKey(...args),
        () => read(...args),
        signedOut,
        () => void revalidate(base.keyFor(...args)),
      ),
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
