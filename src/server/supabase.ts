import 'server-only';

// Supabase clients for the server side, composed over Solid's request event
// exactly like a session library: @supabase/ssr is a cookie library, and
// the request event gives it a place to read and write.
//
// The request-scoped client carries the user's Supabase cookies, so every
// .from() query runs under the caller's JWT and Postgres RLS is the actual
// security layer. Session checks go through the two gates in
// src/lib/require-user.ts (#127): requireUser verifies the access token
// locally (auth.getClaims — signature + expiry, no Auth round trip), and
// requireFreshUser asks Supabase Auth (auth.getUser) for actions that
// must refuse a revoked session at once. The service client bypasses RLS
// and exists only for administrative calls (signed storage URLs) — never
// for anything shaped like a user read.
import { getRequestEvent } from '@solidjs/web';
import type { RequestEvent, ResponseStub } from '@solidjs/web';
import { createServerClient } from '@supabase/ssr';
import { parseCookie, stringifySetCookie } from 'cookie';
import { env } from 'virtual:solid-env/server';

import { timedFetch } from './server-timing';
import type { Database } from '../types/database.generated';

function event(): RequestEvent & { response: ResponseStub } {
  const e = getRequestEvent();
  if (!e) {
    throw new Error(
      'supabase: no request event — call within a server function, SSR handler, or middleware',
    );
  }
  return e as RequestEvent & { response: ResponseStub };
}

/**
 * A Supabase client bound to the current request's cookies. Session
 * cookies written by auth flows (verifyOtp, signOut) append to the
 * response stub and ride whatever response leaves the request.
 * Inside a server-function call the client's fetch is wrapped to
 * tally every Supabase round trip into the request's Server-Timing
 * header (src/server/server-timing.ts).
 */
export function createSupabaseRequestClient() {
  const e = event();
  const timing = e.locals.serverTiming;
  return createServerClient<Database>(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    ...(timing ? { global: { fetch: timedFetch(timing) } } : {}),
    cookies: {
      getAll() {
        const jar = parseCookie(e.request.headers.get('cookie') ?? '');
        return Object.entries(jar).map(([name, value]) => ({ name, value: value ?? '' }));
      },
      setAll(cookies) {
        for (const { name, value, options } of cookies) {
          e.response.headers.append(
            'set-cookie',
            stringifySetCookie({ name, value: value ?? '', ...options }),
          );
        }
      },
    },
  });
}

/**
 * A client with NO session, for questions a signed-out visitor asks
 * (card #251). The request client would attach whatever cookies the
 * browser still holds, and a dead session there made the sign-in page
 * refuse the very visitor trying to sign in again.
 */
export function createSupabaseAnonymousClient() {
  const timing = getRequestEvent()?.locals.serverTiming;
  return createServerClient<Database>(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    ...(timing ? { global: { fetch: timedFetch(timing) } } : {}),
    cookies: { getAll: () => [], setAll: () => {} },
  });
}

/**
 * A client over a cookie header the caller kept aside, writing nothing
 * back — for ending a session the browser has already let go of (the
 * offline sign-out, #254). It can do only what those tokens allow.
 */
export function createSupabaseDetachedClient(cookieHeader: string) {
  const timing = getRequestEvent()?.locals.serverTiming;
  const jar = parseCookie(cookieHeader);
  return createServerClient<Database>(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    ...(timing ? { global: { fetch: timedFetch(timing) } } : {}),
    cookies: {
      getAll: () => Object.entries(jar).map(([name, value]) => ({ name, value: value ?? '' })),
      setAll: () => {},
    },
  });
}

/**
 * The service-role client — RLS is OFF for this one. Administrative use
 * only (issuing signed storage URLs). Anything user-shaped goes through
 * createSupabaseRequestClient() so RLS applies. Its round trips count
 * into the request's Server-Timing tally like the request client's.
 * Every caller today sits inside a server function, but the event
 * lookup stays optional: this constructor never required a request
 * before #125, and a request-less build simply skips the wrap.
 */
export function createSupabaseServiceClient() {
  const timing = getRequestEvent()?.locals.serverTiming;
  return createServerClient<Database>(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    ...(timing ? { global: { fetch: timedFetch(timing) } } : {}),
    cookies: { getAll: () => [], setAll: () => {} },
  });
}
