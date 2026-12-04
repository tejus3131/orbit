// The "row not found (or hidden by RLS)" failure, shared by the server
// functions that throw it (#230). Production sanitizes server-function
// errors to "Internal Server Error" unless marked safe, so the old bare
// `new Error('Message not found or no access')` reached the browser as a
// generic 500 — indistinguishable from a real outage. This one is marked
// safe and carries a stable code; the message doubles as the signal
// because a custom property may not survive the RPC round-trip (same
// shape as auth-required, card #105; the fuller error catalogue is #120).
import { markSafeError } from '@solidjs/web';

export const NOT_FOUND_CODE = 'NOT_FOUND';
export const NOT_FOUND_MESSAGE = 'Not found';

export class NotFoundError extends Error {
  readonly code = NOT_FOUND_CODE;

  constructor() {
    super(NOT_FOUND_MESSAGE);
    this.name = 'NotFoundError';
    markSafeError(this);
  }
}

/** True when a thrown value (an Error or its reconstructed plain object)
 *  means the addressed row doesn't exist for this caller — deleted
 *  already, or never visible under RLS. */
export function isNotFound(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false;
  const { code, message } = cause as { code?: unknown; message?: unknown };
  return code === NOT_FOUND_CODE || message === NOT_FOUND_MESSAGE;
}
