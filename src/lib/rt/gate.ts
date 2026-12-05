// The realtime transport v2 SPIKE's flag gate (card #133, the RFC's
// `?rt=1` scope — docs/rfcs/2026-12-realtime-transport-v2.md § Performance
// budget). This is a measurement instrument, not a release flag: it never
// enters the PostHog flag registry, it exists so the maintainer can flip
// the v2 path on for one browsing session and compare the numbers.
//
// Contract (the spike's hard rule): with the flag OFF, behavior must be
// byte-identical to today. The gate is therefore a pure read — one query
// param or cookie check — and every consumer branches on it before doing
// anything else; no channel, socket or code path exists behind `false`.
//
// The query param is the RFC's wording (`?rt=1`); because a board open is
// a navigation (the param would be lost the moment the viewer moves), the
// decision persists to a session cookie the first time the param is seen,
// and `?rt=0` clears it. Pure helpers are exported for tests; the DOM
// access stays in the one impure read below.
import { isServer } from '@solidjs/web';

export const RT_SPIKE_COOKIE = 'rt_spike';

/** What the URL asks: true (?rt=1), false (?rt=0), or null (no param).
 *  Accepts a search string or a full path+search. */
export function rtParam(search: string): boolean | null {
  const query = search.includes('?') ? search.slice(search.indexOf('?')) : search;
  const value = new URLSearchParams(query).get('rt');
  if (value === '1') return true;
  if (value === '0') return false;
  return null;
}

/** Pure cookie read: is the spike's session cookie set to on? */
export function rtCookieEnabled(cookie: string | null | undefined): boolean {
  if (!cookie) return false;
  return cookie.split(';').some((part) => part.trim() === `${RT_SPIKE_COOKIE}=1`);
}

/**
 * The spike's one decision point. Server-side (SSR) this is always
 * false: the v2 path is client-only by design (the browser joins the
 * topics; the server producers are what it replaces), so the server
 * never renders the v2 surface and the flag check costs one `isServer`
 * branch on the render path.
 *
 * The `?rt=` param, when present, WINS and is persisted to the session
 * cookie (1 → set, 0 → cleared) so the decision survives navigation;
 * without a param the cookie alone decides.
 */
export function rtSpikeEnabled(): boolean {
  if (isServer) return false;
  const param = rtParam(window.location.search);
  if (param !== null) {
    // Session cookie (no max-age): the spike lives for the browsing
    // session, never survives the browser closing. SameSite=Lax: a
    // same-site measurement flag, never sent cross-site.
    document.cookie = param
      ? `${RT_SPIKE_COOKIE}=1; path=/; samesite=lax`
      : `${RT_SPIKE_COOKIE}=; path=/; max-age=0; samesite=lax`;
    return param;
  }
  return rtCookieEnabled(document.cookie);
}
