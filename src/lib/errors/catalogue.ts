// The error catalogue (card #120): the fixed code set every domain
// function raises (docs/standards/errors.md). The DB is the source of
// truth — `orb_raise` (migration 0097) sends errcode P0001, message
// 'ORB_<CODE>' and DETAIL = {"code","message","entity"?} — and this
// module is the TypeScript mirror: the codes, the parser for the
// supabase-js error shape, and the safe error server functions rethrow
// so the human message survives production sanitization.
//
// Why the code rides in `name` (same lesson as not-found/auth-required,
// #230/#105): a failed server function only carries an Error's name and
// message to the browser — custom properties may not survive the wire.
// So OrbitError's name is the handle ('ORB_<CODE>'): the client recovers
// the code from it, and server logs read "ORB_NOT_FOUND: <message>".
import { markSafeError } from '@solidjs/web';

export const ERROR_CODES = [
  'NOT_FOUND',
  'FORBIDDEN',
  'OUT_OF_SCOPE',
  'READ_ONLY',
  'CONFLICT',
  'VALIDATION',
  'RATE_LIMITED',
  'PRECONDITION',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

const CODES: ReadonlySet<string> = new Set(ERROR_CODES);

/** The DETAIL json orb_raise attaches: the code, the free-text message
 *  (the human explanation), and whatever context the raise site added. */
export type OrbitErrorDetail = {
  code: ErrorCode;
  message: string;
  entity?: string;
  op?: string;
  [key: string]: unknown;
};

/** True for a code in the fixed catalogue — not just any ORB_ text. */
export function isErrorCode(code: unknown): code is ErrorCode {
  return typeof code === 'string' && CODES.has(code);
}

/** A thrown catalogue error, safe to show as-is in the UI. */
export class OrbitError extends Error {
  readonly code: ErrorCode;
  readonly detail: OrbitErrorDetail | null;

  constructor(code: ErrorCode, message: string, detail: OrbitErrorDetail | null = null) {
    super(message);
    this.name = `ORB_${code}`;
    this.code = code;
    this.detail = detail;
    markSafeError(this);
  }
}

/** What readOrbitError reports about any thrown value: the code, the
 *  human message (never the raw handle), and whether retrying could
 *  help. UI copy switches on `code`; `message` is the specific reason. */
export type OrbitErrorInfo = {
  code: ErrorCode;
  message: string;
  detail: OrbitErrorDetail | null;
  retryable: boolean;
};

const ORB_HANDLE = /^ORB_([A-Z]+(?:_[A-Z]+)*)$/;

function codeFromHandle(text: unknown): ErrorCode | null {
  if (typeof text !== 'string') return null;
  const match = ORB_HANDLE.exec(text.trim());
  return match && isErrorCode(match[1]) ? match[1] : null;
}

/** The DETAIL json arrives as text (PostgrestError.details) or already
 *  parsed (an OrbitError's detail). Defensive in both directions: a
 *  raise without detail, or detail that is not json, is not an error
 *  here — the code alone still carries the failure. */
function parseDetail(raw: unknown): OrbitErrorDetail | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const detail = raw as Record<string, unknown>;
    return isErrorCode(detail.code) ? (detail as unknown as OrbitErrorDetail) : null;
  }
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const detail = parsed as Record<string, unknown>;
    return isErrorCode(detail.code) ? (detail as unknown as OrbitErrorDetail) : null;
  } catch {
    return null;
  }
}

/** The generic per-code copy — the last resort when no specific message
 *  traveled (the raise sites almost always send one in the detail). */
const DEFAULT_COPY: Record<ErrorCode, string> = {
  NOT_FOUND: 'Not found',
  FORBIDDEN: 'You don\u2019t have access to do that',
  OUT_OF_SCOPE: 'That is outside this connection\u2019s allowed workspaces',
  READ_ONLY: 'You only have view access to this board',
  CONFLICT: 'That change conflicts with something that already exists',
  VALIDATION: 'That request is not valid',
  RATE_LIMITED: 'Too many requests \u2014 try again in a moment',
  PRECONDITION: 'Something has to change first before this can work',
};

/** Retrying makes sense only when the refusal was about timing: a rate
 *  limit clears on its own. Everything else fails the same way again
 *  until the request or the state changes. */
export function isRetryableCode(code: ErrorCode): boolean {
  return code === 'RATE_LIMITED';
}

/** Parse a domain raise as it arrives through supabase-js: message
 *  'ORB_<CODE>' (P0001), the DETAIL json in `details`. Returns null for
 *  anything that is not a catalogue failure — the caller decides what
 *  the fallback is, so a network or PostgREST error never masquerades
 *  as a catalogue code. */
export function orbitFromPostgrest(
  err: {
    message?: string | null;
    details?: string | null;
  } | null,
): OrbitError | null {
  const code = codeFromHandle(err?.message);
  if (!code) return null;
  const detail = parseDetail(err?.details);
  const message = (typeof detail?.message === 'string' && detail.message) || DEFAULT_COPY[code];
  return new OrbitError(code, message, detail);
}

/** Read a catalogue error out of ANY thrown value: an OrbitError in
 *  process, the plain object a failed server function reconstructs
 *  (name carries the handle), or a raw supabase-js PostgrestError whose
 *  message is the handle. The returned message is always human text —
 *  never the raw 'ORB_<CODE>' handle. */
export function readOrbitError(cause: unknown): OrbitErrorInfo | null {
  // A bare 'ORB_<CODE>' string — the handle with nothing else.
  const stringCode = codeFromHandle(cause);
  if (stringCode) {
    return {
      code: stringCode,
      message: DEFAULT_COPY[stringCode],
      detail: null,
      retryable: isRetryableCode(stringCode),
    };
  }
  if (!cause || typeof cause !== 'object') return null;
  const value = cause as Record<string, unknown>;
  // An in-process OrbitError carries its code as a property; after the
  // server-function wire only name and message survive, so the handle
  // rides in name; a raw supabase-js error has it as the message.
  const code = isErrorCode(value.code)
    ? value.code
    : (codeFromHandle(value.name) ?? codeFromHandle(value.message));
  if (!code) return null;
  // An in-process OrbitError carries its detail parsed; a PostgrestError
  // carries it as text in `details`; the wire may strip it entirely.
  const detail = parseDetail(value.detail) ?? parseDetail(value.details);
  const raw = value.message;
  const message =
    (typeof raw === 'string' && !ORB_HANDLE.test(raw.trim()) && raw) ||
    (typeof detail?.message === 'string' && detail.message) ||
    DEFAULT_COPY[code];
  return { code, message, detail, retryable: isRetryableCode(code) };
}

/** The code of a thrown value, when it is a catalogue failure. */
export function errorCodeOf(cause: unknown): ErrorCode | null {
  return readOrbitError(cause)?.code ?? null;
}
