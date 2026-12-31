// The signed-out gate for app routes (card #105). Without it a deep link
// to /b/<id>, /search, /profile… rendered and then died on the first
// server function ("Sign in first") instead of sending the visitor to
// sign-in and back.
//
// Every path falls into one of three buckets:
//  * app     — needs a session; signed-out document requests 302 to
//              /auth?next=<path+query>.
//  * public  — the explicit allow-list below; always passes through.
//  * unknown — anything else (typos, /_server RPC, build assets, files in
//              public/) passes through too. Gating unknown paths would turn
//              a mistyped URL into a sign-in wall and make the 404 page
//              depend on the session; the 404 route itself reads no user
//              data, so letting it render signed-out leaks nothing.
// auth-guard.test.ts walks src/routes and fails if a page route lands in
// "unknown", so a new route must be classified on purpose.
//
// The session check is cookie PRESENCE only — no network. A present but
// expired or revoked session passes the gate and fails in the server
// function with AuthRequiredError instead; verifying the JWT here
// (getClaims) is a separate card. `/auth` is the one exception: sending
// someone on from it on a dead cookie would bounce them between it and the
// page that refused them, so there the session is checked with Auth, the
// same gate the pages' profile read uses (a revoked one fails both).
import type { StartMiddleware } from '@solidjs/vite-plugin';
import { parseCookie } from 'cookie';

import { OPEN, isAppPath } from '../lib/nav/addresses';
import { safeNext, signInHref } from '../lib/next-path';
import { requireFreshUser } from '../lib/require-user';
import { createSupabaseRequestClient } from './supabase';

/** Public surfaces: each one either needs no session or handles the
 *  signed-out case itself (the consent page's sign-in panel, the invite
 *  page's own redirect, the playground's server gate, API routes that
 *  answer with a 401 rather than an HTML redirect). */
const PUBLIC_EXACT = [
  '/',
  '/auth',
  '/welcome',
  '/usage-data',
  '/terms',
  '/privacy',
  '/contact',
  '/blog',
  '/mcp/authorize',
] as const;
const PUBLIC_PREFIXES = [
  '/auth/',
  '/docs/',
  '/blog/',
  '/invite/',
  '/unsubscribe/',
  '/api/',
  '/.well-known/',
  '/playground',
] as const;

export type RouteAccess = 'app' | 'public' | 'unknown';

function matches(path: string, exact: readonly string[], prefixes: readonly string[]): boolean {
  return (
    exact.some((p) => path === p || path === `${p}/`) || prefixes.some((p) => path.startsWith(p))
  );
}

export function routeAccess(pathname: string): RouteAccess {
  // The public list wins: it is the explicit allow-list.
  if (matches(pathname, PUBLIC_EXACT, PUBLIC_PREFIXES)) return 'public';
  if (isAppPath(pathname)) return 'app';
  return 'unknown';
}

// @supabase/ssr stores the session as `sb-<project-ref>-auth-token`,
// split into `.0`, `.1`… chunks when it outgrows one cookie. The PKCE
// `-code-verifier` cookie is not a session and must not count.
const SESSION_COOKIE = /^sb-.+-auth-token(?:\.\d+)?$/;

export function hasSessionCookie(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;
  const jar = parseCookie(cookieHeader);
  return Object.entries(jar).some(([name, value]) => SESSION_COOKIE.test(name) && !!value);
}

export const authGuard: StartMiddleware = (event, next) => {
  const { request } = event;
  // Only page loads redirect: a POST here is a form action, and its
  // server function answers for itself.
  if (request.method !== 'GET' && request.method !== 'HEAD') return next();
  const url = new URL(request.url);
  // Where Orbit is closed the address stays, and App.tsx draws the closed screen.
  if (event.locals.closedCountry && url.pathname !== '/auth') return next();
  // Sign-in is for the signed out: a signed-in visitor is sent on before
  // anything renders. A failed link or provider (`error`) still shows.
  if (url.pathname === '/auth') {
    if (url.searchParams.has('error')) return next();
    if (!hasSessionCookie(request.headers.get('cookie'))) return next();
    return signedIn().then((yes) => {
      if (!yes) return next();
      const response = redirectTo(safeNext(url.searchParams.get('next')) ?? OPEN);
      // The check may have rotated the session: the new cookies ride along.
      for (const cookie of event.response.headers.getSetCookie()) {
        response.headers.append('set-cookie', cookie);
      }
      return response;
    });
  }
  if (routeAccess(url.pathname) !== 'app') return next();
  if (hasSessionCookie(request.headers.get('cookie'))) return next();
  return redirectTo(signInHref(url.pathname + url.search));
};

/** Unverifiable (Auth unreachable) is not signed in: show the page. */
async function signedIn(): Promise<boolean> {
  try {
    return (await requireFreshUser(createSupabaseRequestClient())) !== null;
  } catch {
    return false;
  }
}

function redirectTo(location: string): Response {
  return new Response(null, {
    status: 302,
    // Session-dependent: a shared cache must never replay it to the other
    // kind of visitor.
    headers: { Location: location, 'Cache-Control': 'private, no-store' },
  });
}
