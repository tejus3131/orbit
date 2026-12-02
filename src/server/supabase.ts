import 'server-only';

// Supabase clients for the server side, composed over Solid's request event
// exactly like a session library: @supabase/ssr is a cookie library, and
// the request event gives it a place to read and write.
//
// The request-scoped client carries the user's Supabase cookies, so
// .auth.getUser() and every .from() query run under the caller's JWT and
// Postgres RLS is the actual security layer. The service client bypasses
// RLS and exists only for administrative calls (signed storage URLs) —
// never for anything shaped like a user read.
import { getRequestEvent } from '@solidjs/web';
import type { RequestEvent, ResponseStub } from '@solidjs/web';
import { createServerClient } from '@supabase/ssr';
import { parseCookie, stringifySetCookie } from 'cookie';
import { env } from 'virtual:solid-env/server';

import { timedFetch, type ServerTimingTotals } from './server-timing';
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

/** The Server-Timing tally of the current server-function request, when
 *  there is one (the middleware sets it for /_server requests only —
 *  page renders and API routes have no header to feed, so their
 *  clients run unwrapped). */
function requestTiming(): ServerTimingTotals | undefined {
  return event().locals.serverTiming;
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
 * The service-role client — RLS is OFF for this one. Administrative use
 * only (issuing signed storage URLs). Anything user-shaped goes through
 * createSupabaseRequestClient() so RLS applies. Its round trips count
 * into the request's Server-Timing tally like the request client's.
 */
export function createSupabaseServiceClient() {
  const timing = requestTiming();
  return createServerClient<Database>(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    ...(timing ? { global: { fetch: timedFetch(timing) } } : {}),
    cookies: { getAll: () => [], setAll: () => {} },
  });
}
