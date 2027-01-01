// Server-only: the OAuth initiation core and the Supabase-auth error map.
// They live outside src/lib/auth.ts on purpose — that file is imported by
// client modules, and any top-level function in it that touches
// server/supabase (without a 'use server' body) drags the server env into
// the browser bundle and fails the client build.
import { getRequestEvent } from '@solidjs/web';
import { stringifySetCookie } from 'cookie';

import { safeNext } from '../lib/next-path';
import { sendEvents, type ServerEvent } from './events';
import { friendlyError } from './friendly';
import { createSupabaseRequestClient } from './supabase';

/** Which door someone tried, counted without them: together with `signed_in` it
 *  shows where people drop out. */
export const signInRequested = (method: string, formData: FormData): ServerEvent => ({
  event: 'sign_in_requested',
  properties: {
    method,
    form: formData.get('form') === 'create' ? 'create' : 'sign_in',
    invited: String(formData.get('next') ?? '').startsWith('/invite/'),
  },
});

/**
 * The OAuth initiation core, shared by the form action (and testable
 * without the action wrapper): validates the provider, queues the return
 * path on the ob_next cookie, and asks Supabase for the provider URL.
 * The caller turns the returned URL into a redirect.
 */
export async function startProviderSignIn(formData: FormData): Promise<{ url: string }> {
  const provider = String(formData.get('provider') ?? '');
  if (provider !== 'google' && provider !== 'github') {
    throw friendlyError('Unknown sign-in provider');
  }
  const request = getRequestEvent()?.request;
  if (!request) throw new Error('signInWithProvider: no request event');
  const origin = new URL(request.url).origin;

  const rawNext = String(formData.get('next') ?? '');
  const next = safeNext(rawNext);
  if (next) {
    getRequestEvent()?.response.headers.append(
      'set-cookie',
      stringifySetCookie({
        name: 'ob_next',
        value: next,
        path: '/',
        sameSite: 'lax',
        maxAge: 3600,
      }),
    );
  }

  const supabase = createSupabaseRequestClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: `${origin}/auth/confirm`,
      // PKCE is @supabase/ssr's default flow; the code verifier lands in a
      // cookie on this response and the code comes back to /auth/confirm.
      skipBrowserRedirect: false,
    },
  });
  if (error) throw friendlyError(providerError(error));
  if (!data?.url) throw friendlyError('Could not start the sign-in — try again.');
  sendEvents([signInRequested(provider, formData)]);
  return { url: data.url };
}

/** Map a Supabase auth error to a user-facing message. Known codes get
 *  actionable copy; unknown ones collapse to a neutral sentence — raw
 *  GoTrue text can name internal endpoints or reveal account state, so
 *  it never passes through (the same policy confirm.ts applies). */
export function providerError(error: { message: string; status?: number; code?: string }): string {
  if (error.code === 'over_email_send_rate_limit' || error.code === 'over_request_rate_limit') {
    return 'Too many attempts — wait a minute and try again.';
  }
  if (error.code === 'provider_disabled') {
    return 'That sign-in provider is not available right now.';
  }
  if (error.code === 'email_address_not_authorized' || error.code === 'email_address_invalid') {
    return 'That email address cannot be used to sign in.';
  }
  if (error.status && error.status >= 500) {
    return 'The sign-in service is having trouble — try again shortly.';
  }
  return 'Sign-in failed — try again, or use another method.';
}
