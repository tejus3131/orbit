// The "no session" failure, shared by the server functions that throw it
// and the client code that reacts to it (card #105). Production sanitizes
// server-function errors to "Internal Server Error" unless marked safe, so
// the old bare `new Error('Sign in first')` reached the browser as a
// generic 500 — indistinguishable from a real outage. This one is marked
// safe and carries a stable code; the message doubles as the signal
// because a custom property may not survive the RPC round-trip.
import { markSafeError } from '@solidjs/web';

export const AUTH_REQUIRED_CODE = 'AUTH_REQUIRED';
export const AUTH_REQUIRED_MESSAGE = 'Sign in first';

export class AuthRequiredError extends Error {
  readonly code = AUTH_REQUIRED_CODE;
  /** A live stream reconnects on every error except a 4xx: without this
   *  an expired session loops on "Reconnecting…" instead of reaching the
   *  boundary that sends the visitor to sign-in (#251). */
  readonly status = 401;

  constructor() {
    super(AUTH_REQUIRED_MESSAGE);
    this.name = 'AuthRequiredError';
    markSafeError(this);
  }
}

/** True when a thrown value (an Error or its reconstructed plain object)
 *  means the caller has no session. */
export function isAuthRequired(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false;
  const { code, message } = cause as { code?: unknown; message?: unknown };
  return code === AUTH_REQUIRED_CODE || message === AUTH_REQUIRED_MESSAGE;
}
