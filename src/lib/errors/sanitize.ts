// The error-field sanitiser (card #122): the enforcement half of the
// telemetry allowlist, shared by the client reporter
// (lib/errors/report.ts) and the server logger (server/logger.ts). An
// error's MESSAGE is the one field that freely carries user content —
// a card title interpolated into a thrown Error, an email in a rejected
// value — so it never travels (docs/runbooks/observability.md rule 3).
// The NAME survives only when it is a plain identifier shape, and a
// STACK survives only as frame lines with no query strings and no
// email-shaped text.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const SAFE_NAME = /^[A-Za-z0-9_$]{1,64}$/;
// A frame ends in its position. A line of a multi-line message that only
// starts with "at" does not.
const FRAME_LINE = /^\s*at\s.*:\d+:\d+\)?\s*$/;
// A frame from an inline script names the page URL, and so its ids.
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const MAX_STACK_LINES = 10;

/** The error's name — its constructor ('TypeError') or catalogue handle
 * ('ORB_NOT_FOUND'), read off an Error or the plain object a failed
 * server function reconstructs on the wire. A name that is not a plain
 * identifier (spaces, punctuation, user text assigned onto `name`)
 * reads as 'Unknown' — provably safe beats trusting the field. */
export function safeErrorName(error: unknown): string {
  const name = (error as { name?: unknown } | null | undefined)?.name;
  return typeof name === 'string' && SAFE_NAME.test(name) ? name : 'Unknown';
}

/** A stack's safe tail: frame lines only. The message line (which
 * repeats the error message — user content) fails the frame filter, and
 * so does any frame with a query string or email-shaped text. Capped,
 * and null when nothing safe remains — dropping a stack is always the
 * right side to err on. */
export function sanitizeStack(stack: unknown): string | null {
  if (typeof stack !== 'string') return null;
  const safe: string[] = [];
  for (const line of stack.split('\n')) {
    if (!FRAME_LINE.test(line)) continue;
    if (line.includes('?') || EMAIL.test(line) || ID.test(line)) continue;
    safe.push(line.trim());
    if (safe.length >= MAX_STACK_LINES) break;
  }
  return safe.length > 0 ? safe.join('\n') : null;
}

/** A sanitized stack in the frame shape PostHog's `$exception_list`
 * carries (card #122): each `at fn (file:line:col)` line parses to a
 * {function, filename, lineno, colno} frame; a line that doesn't parse
 * is dropped. The input is `sanitizeStack`'s output — frame lines only,
 * no message, no ids — so the parse adds nothing the sanitiser didn't
 * already clear. Null when no frame survives. */
export function stackFrames(
  stack: string | null,
): Array<{ function: string | null; filename: string; lineno: number; colno: number }> | null {
  if (!stack) return null;
  const frames: Array<{
    function: string | null;
    filename: string;
    lineno: number;
    colno: number;
  }> = [];
  for (const line of stack.split('\n')) {
    const match = /^at\s+(?:(.+?)\s+\()?(\S+?):(\d+):(\d+)\)?$/.exec(line.trim());
    if (!match) continue;
    frames.push({
      function: match[1] ?? null,
      filename: match[2]!,
      lineno: Number(match[3]),
      colno: Number(match[4]),
    });
  }
  return frames.length > 0 ? frames : null;
}
