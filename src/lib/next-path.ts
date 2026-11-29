// Return-path validation shared by every auth entry point (magic link,
// OAuth, passkey): a `next` value may only ever be a same-origin PATH.
// Anything else — protocol-relative hosts, absolute URLs, schemes, control
// characters — is an open-redirect attempt and collapses to null (the
// caller then lands on `/`).
const MAX_NEXT_LENGTH = 512;

export function safeNext(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const next = raw.trim();
  if (!next || next.length > MAX_NEXT_LENGTH) return null;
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
