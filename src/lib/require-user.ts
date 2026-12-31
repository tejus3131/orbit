// The session gates (card #127). Two verifications, two costs:
//
//  * requireUser — LOCAL: supabase.auth.getClaims() verifies the access
//    token's signature and expiry against the project's cached JWKS
//    (asymmetric signing keys), without a round trip to Supabase Auth.
//    It proves the token is genuine — not that the session is still
//    alive server-side. A signed-out or revoked session keeps passing
//    until its access token expires (up to 1 hour) — the accepted
//    window for everyday actions; RLS still scopes every row to the
//    caller. An expired token with a usable refresh token is refreshed
//    first (getClaims loads the session), and the rotated cookies ride
//    the response as before.
//  * requireFreshUser — FRESH: supabase.auth.getUser() asks Supabase
//    Auth, so a revoked session is refused at once. Sensitive actions
//    gate on this one: account deletion and data export; workspace
//    member, role, ownership and team-membership changes (including
//    creating, deleting and reinstating a team); permanent deletion
//    of a board or workspace; invites
//    (create, resend, revoke, accept) and join/domain settings; board
//    access grants and access requests; agent connections (MCP consent,
//    creating, editing, revoking tokens); passkey and profile security
//    changes; account-level actions that finish on the service client.
//    A service-client side effect (sending notifications, filling actor
//    names into the inbox) does not change an action's class. When in
//    doubt, use this one.
//
// Both answer "no session" with null — each call site keeps its own
// signed-out behavior (a throw, a redirect, an empty result). Never
// use the result without the null check. For requireUser, null means
// a POSITIVE refusal only (card #251): a session the Auth server (or
// a local cryptographic proof) said is gone. When the ask itself never
// got through — offline, a timeout, an abort, a 5xx — requireUser
// throws instead, so a caller can never mistake a dead network for a
// dead session: nothing redirects, signs out or purges on the way to
// the catch.
//
// The difference between requireUser and requireFreshUser is one line
// of code away from a security hole, so scripts/check-auth-guards.mjs
// (part of `pnpm lint`) fails on any direct .auth.getUser() /
// .auth.getClaims() outside this file.
import { isAuthApiError, isAuthRetryableFetchError } from '@supabase/supabase-js';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { getRequestEvent } from '@solidjs/web';

declare module '@solidjs/web' {
  interface RequestEventLocals {
    /** Who this request turned out to be, for its log line and trace. */
    accountId?: string;
  }
}

function noteAccount(id: string): void {
  const event = getRequestEvent();
  if (event) event.locals.accountId = id;
}

/**
 * The verified caller for everyday actions. Carries ONLY the id (the
 * `sub` claim): the one field everyday call sites read. Claims also
 * carry email and user/app metadata, but those are minted into the
 * token at sign-in and go stale until it refreshes — a call site that
 * needs them belongs on requireFreshUser (the full Auth user object).
 */
type LocalUser = { id: string };

/**
 * The everyday gate — local JWT verification (getClaims). Null = no
 * valid session: missing cookie, a token past expiry with no usable
 * refresh token, or a tampered token. Rejecting means "signed out",
 * never a thrown decoding error — a mangled cookie is not a 500.
 */
export async function requireUser(supabase: SupabaseClient): Promise<LocalUser | null> {
  let outcome: Awaited<ReturnType<typeof supabase.auth.getClaims>>;
  try {
    outcome = await supabase.auth.getClaims();
  } catch {
    // getClaims rethrows non-Auth decode failures (a cookie token that
    // is valid base64url but not JSON) instead of returning them; a
    // garbage cookie is "no valid session", the same answer the Auth
    // server would give.
    return null;
  }
  const { data, error } = outcome;
  if (error) {
    // The ask failed, the session was not refused. auth-js folds every
    // unreachable/aborted/5xx answer into AuthRetryableFetchError (the
    // refresh that would have purged the session only runs on a
    // POSITIVE refusal), so throwing here keeps the failure transient:
    // a live source reconnects, a send stays on the retry schedule —
    // being offline never reads as signed out (#251).
    if (isAuthRetryableFetchError(error)) throw error;
    // A 5xx that arrived as a plain api error is the same story: the
    // server said "not me", not "no session".
    if (isAuthApiError(error) && error.status >= 500) throw error;
    // Everything else is a positive answer: a refused refresh, a 401
    // from the /user fallback, a provably bad token.
    return null;
  }
  if (!data?.claims?.sub) return null;
  noteAccount(data.claims.sub);
  return { id: data.claims.sub };
}

/**
 * The sensitive gate — asks Supabase Auth (getUser), so a session
 * revoked server-side is refused at once. Null = no session.
 */
export async function requireFreshUser(supabase: SupabaseClient): Promise<User | null> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) return null;
  noteAccount(data.user.id);
  return data.user;
}
