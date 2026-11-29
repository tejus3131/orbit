// The auth landing route. Magic links and OAuth both end here: the email
// link goes to Supabase's verify endpoint, which redirects here; the OAuth
// provider returns to Supabase's /auth/v1/callback, which 302s here with a
// PKCE code. @supabase/ssr uses the PKCE flow by default, so the redirect
// carries an authorization `code` (redeemed with the code-verifier cookie
// the sign-in call stored); the token_hash form is kept for explicit-OTP
// links. Either way this handler establishes the session — whose cookies
// ride the redirect out. It's an API route (GET export), dispatched by the
// createAPIHandler middleware.
import type { APIHandler } from 'filesystem-routing/api';
import type { RequestEvent, ResponseStub } from '@solidjs/web';
import type { VerifyOtpParams } from '@supabase/supabase-js';
import { stringifySetCookie } from 'cookie';

import { safeNext } from '../../lib/next-path';
import { createSupabaseRequestClient } from '../../server/supabase';

/** A 302 that carries any session cookies the auth flow queued on the
 *  response stub — merged manually so it never depends on the host. */
function redirectTo(event: RequestEvent & { response: ResponseStub }, path: string): Response {
  const origin = new URL(event.request.url).origin;
  const headers = new Headers({ location: `${origin}${path}` });
  for (const cookie of event.response.headers.getSetCookie()) {
    headers.append('set-cookie', cookie);
  }
  return new Response(null, { status: 302, headers });
}

/** Map a GoTrue exchange failure to a short, actionable, non-leaking
 *  message. Raw provider/GoTrue text can name internal endpoints or
 *  reveal whether an account exists — the codes below are the ones a
 *  user can act on; everything else collapses to one neutral sentence. */
function confirmError(code: string | null, raw: string): string {
  switch (code) {
    case 'otp_expired':
    case 'flow_state_expired':
      return 'That link has expired — request a new one.';
    case 'flow_state_not_found':
    case 'bad_code_verifier':
      // A reused or foreign link (the PKCE verifier cookie is gone or was
      // already consumed) — indistinguishable from a forged link, and
      // neither leaks account state.
      return 'That link was already used or is invalid — request a new one.';
    case 'otp_disabled':
    case 'email_address_not_authorized':
      return 'Email sign-in is not available for this address.';
    case 'over_email_send_rate_limit':
      return 'Too many attempts — wait a minute and request a new link.';
    default:
      break;
  }
  if (raw.includes('already been used') || raw.includes('already confirmed')) {
    return 'That link was already used — request a new one.';
  }
  return 'That sign-in link did not work — request a new one.';
}

export const GET: APIHandler = async (event) => {
  // The API event is the core request event with matched params added on;
  // the assertion is for the type checker only.
  const e = event as unknown as RequestEvent & { response: ResponseStub };
  const url = new URL(e.request.url);

  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type');
  // OAuth error surface: the provider (or Supabase) bounced with an error
  // instead of a code — access_denied is a user cancellation, the rest are
  // provider/config failures. Never echo provider text back.
  const oauthError = url.searchParams.get('error');

  if (oauthError) {
    // The user only ever sees the neutral sentence below, so the provider's
    // real reason (e.g. a duplicate-email linking conflict) lives in the
    // Workers logs alone.
    console.warn(
      '[authConfirm] provider error:',
      oauthError,
      url.searchParams.get('error_code') ?? '',
      url.searchParams.get('error_description') ?? '',
    );
    const message =
      oauthError === 'access_denied'
        ? 'Sign-in was cancelled — nothing was shared.'
        : 'The sign-in provider reported a problem — try again.';
    return redirectTo(e, `/sign-in?error=${encodeURIComponent(message)}`);
  }

  if (!code && !(tokenHash && type)) {
    return redirectTo(
      e,
      `/sign-in?error=${encodeURIComponent('That sign-in link is incomplete — request a new one.')}`,
    );
  }

  const supabase = createSupabaseRequestClient();
  let error = null as { message: string; code?: string } | null;
  if (code) {
    // PKCE: redeem the authorization code with the verifier cookie.
    ({ error } = await supabase.auth.exchangeCodeForSession(code));
  } else {
    ({ error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash!,
      type: type as VerifyOtpParams['type'],
    }));
  }
  if (error) {
    console.warn('[authConfirm] exchange failed:', error.code ?? '', error.message);
    const message = confirmError(error.code ?? null, error.message);
    return redirectTo(e, `/sign-in?error=${encodeURIComponent(message)}`);
  }
  // One-hop landing from the sign-in cookie (invite flow): same-origin
  // paths only, consumed on use. The cookie value is URL-encoded
  // (stringifySetCookie encodes `/`), so decode before validating — a
  // malformed value decodes to null (never a 500 on the auth landing).
  const rawNext = e.request.headers.get('cookie')?.match(/(?:^|;\s*)ob_next=([^;\s]*)/)?.[1];
  let decodedNext: string | null = null;
  if (rawNext !== undefined) {
    try {
      decodedNext = decodeURIComponent(rawNext);
    } catch {
      decodedNext = null;
    }
  }
  const safeNextPath = safeNext(decodedNext) ?? '/';
  if (safeNextPath !== '/') {
    e.response.headers.append(
      'set-cookie',
      stringifySetCookie({ name: 'ob_next', value: '', path: '/', sameSite: 'lax', maxAge: 0 }),
    );
  }
  return redirectTo(e, safeNextPath);
};
