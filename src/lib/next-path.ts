// Return-path validation shared by every auth entry point (magic link,
// OAuth, passkey): a `next` value may only ever be a same-origin PATH.
// Anything else — protocol-relative hosts, absolute URLs, schemes, control
// characters — is an open-redirect attempt and collapses to null (the
// caller then lands on `/home`).
//
// The cap must fit a real MCP consent URL (/mcp/authorize with client_id,
// redirect_uri, PKCE challenge, state, scope, resource — all URL-encoded,
// ~1 KB in practice), which the old 512 silently dropped. The value then
// rides the `ob_next` cookie, which stringifySetCookie encodes once more
// (`/` → `%2F`, `%` → `%25`), so a path can grow up to 3x on the wire;
// browsers silently drop a cookie over ~4096 bytes, so the ENCODED form is
// capped too, leaving headroom for the name and attributes.
const MAX_NEXT_LENGTH = 2048;
const MAX_ENCODED_NEXT_LENGTH = 3072;

export function safeNext(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const next = raw.trim();
  if (!next || next.length > MAX_NEXT_LENGTH) return null;
  if (encodeURIComponent(next).length > MAX_ENCODED_NEXT_LENGTH) return null;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return null;
  // Backslashes and control characters (including whitespace) are request-
  // smuggling material — some servers normalize `\` to `/` or split on CRLF.
  // eslint-disable-next-line no-control-regex -- the control characters ARE the finding
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return null;
  // A same-origin check via a fixed base: an absolute URL ("https://evil.com")
  // parses with a foreign origin; a path stays on the base's origin.
  try {
    const url = new URL(next, 'https://orbit.internal');
    if (url.origin !== 'https://orbit.internal') return null;
  } catch {
    return null;
  }
  return next;
}

/** The sign-in URL that returns to `path` (pathname + search) afterwards. */
export function signInHref(path: string): string {
  const next = safeNext(path);
  return next && next !== '/' ? `/auth?next=${encodeURIComponent(next)}` : '/auth';
}

/** #114 — true from the moment this tab hears an explicit
 *  session-ended broadcast until its next session read flips to a
 *  user: the flip the tab is about to observe lands on the signed-out
 *  home, so a guarded route's sign-in bounce (the board route's
 *  expired-session redirect) must yield to it. Cleared when a new
 *  session begins — while signed out no guarded route can fire (there
 *  is no session left to expire), so the flag cannot outlive its
 *  moment. */
let homeLanding = false;

/** True while an explicit session end is landing this tab on home. */
export function homeLandingPending(): boolean {
  return homeLanding;
}

/** Where a page whose session ended goes: sign-in and back here, or the front
 *  page after a sign-out somewhere else. */
export function afterSessionEnd(path: string): string {
  return homeLanding ? '/' : signInHref(path);
}

export function homeLandingHeard(): void {
  homeLanding = true;
}

/** A new session began — the home landing, if any, has happened. */
export function homeLandingSettled(): void {
  homeLanding = false;
}
