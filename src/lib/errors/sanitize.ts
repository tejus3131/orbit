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
// Safari and Firefox write `name@address:line:column`.
const AT_SIGN_FRAME = /^\s*([\w$.<>/]*|(?:global|module|eval) code)@(https?:\/\/\S+:\d+:\d+)\s*$/;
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
  for (const raw of stack.split('\n')) {
    const other = AT_SIGN_FRAME.exec(raw);
    const line = other ? `at ${other[1] || '<anonymous>'} (${other[2]})` : raw;
    if (!FRAME_LINE.test(line)) continue;
    if (line.includes('?') || EMAIL.test(line) || ID.test(line)) continue;
    safe.push(line.trim());
    if (safe.length >= MAX_STACK_LINES) break;
  }
  return safe.length > 0 ? safe.join('\n') : null;
}

export type StackPlatform = 'web:javascript' | 'node:javascript';

export type StackFrame = {
  platform: StackPlatform;
  function: string;
  filename: string;
  lineno: number;
  colno: number;
  in_app: boolean;
  /** Which uploaded source map turns this frame back into our code. */
  chunk_id?: string;
};

const FRAME = /^at\s+(?:(.+?)\s+\()?(\S+?):(\d+):(\d+)\)?$/;

/** The file each uploaded source map belongs to. The upload step
 *  (`hog error-tracking process`) adds a line to every built file that
 *  notes its id here, under the stack of that line. */
function chunkIds(): Map<string, string> {
  const noted = (globalThis as { _posthogChunkIds?: Record<string, string> })._posthogChunkIds;
  const ids = new Map<string, string>();
  for (const [stack, id] of Object.entries(noted ?? {})) {
    const first = FRAME.exec(sanitizeStack(stack)?.split('\n')[0] ?? '');
    if (first) ids.set(first[2]!, id);
  }
  return ids;
}

/** A sanitized stack in the frame shape PostHog's `$exception_list`
 * carries (card #122). The input is `sanitizeStack`'s output (frame lines
 * only, no message, no ids), so the parse adds nothing the sanitiser
 * didn't already clear. PostHog refuses the whole event when a frame has
 * no `platform`, and reads the frames oldest call first. Null when no
 * frame survives. */
export function stackFrames(
  stack: string | null,
  platform: StackPlatform = 'web:javascript',
): StackFrame[] | null {
  if (!stack) return null;
  const ids = chunkIds();
  const frames: StackFrame[] = [];
  for (const line of stack.split('\n')) {
    const match = FRAME.exec(line.trim());
    if (!match) continue;
    const id = ids.get(match[2]!);
    frames.push({
      platform,
      function: !match[1] || match[1] === '<anonymous>' ? '?' : match[1],
      filename: match[2]!,
      lineno: Number(match[3]),
      colno: Number(match[4]),
      in_app: true,
      ...(id ? { chunk_id: id } : {}),
    });
  }
  return frames.length > 0 ? frames.reverse() : null;
}
