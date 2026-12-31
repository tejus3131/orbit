// The server middleware chain (wired via `start.middleware` in
// vite.config.ts). Each function is `(event, next) => Response`: the request
// is `event.request`, and `next()` takes no arguments — assign
// `event.request` before calling it to hand a different request downstream.
// Per-request render inputs (`event.nonce`, `event.renderMode`) go on the
// event before `next()` too, since the page render runs inside it. The chain
// fronts every request the server dispatches — page renders, server function
// calls, and API routes alike — and runs inside the request-event scope, so
// getRequestEvent() and the session helpers work here exactly as in
// application code.
import type { StartMiddleware } from '@solidjs/vite-plugin';
import { createAPIHandler } from 'filesystem-routing/api';
import routes from 'virtual:file-routes';

// The first-party PostHog proxy lives in src/server/posthog-proxy.ts (its
// own leg, tested there): the browser SDK points at OUR origin and the leg
// forwards ONLY the SDK's known endpoint families upstream — a same-domain
// path beats the ad-blocker blocklists that match *.posthog.com.
import { anyBuild } from './server/any-build';
import { authGuard } from './server/auth-guard';
import { countryGate } from './server/countries';
import { forwards } from './server/forwards';
import { isAppPath } from './lib/nav/addresses';
import { posthogProxy } from './server/posthog-proxy';
import { securityHeaders } from './server/security-headers';
import { serverTiming } from './server/server-timing';
import { requestLogger } from './server/logger';
import { shellRoute } from './server/shell';

// createAPIHandler serves the GET/POST/... exports of route modules
// (see src/routes/api) and passes everything else down the chain. It takes
// the request event directly and hands that same event to the handler, with
// the matched params written onto it.

// ── crawler hygiene ───────────────────────────────────────────────────────
// Auth-gated HTML routes are noindexed at the middleware (the belt) —
// public/_headers covers the static-asset layer the middleware never sees
// (the braces). App routes carry no SEO value and leak board/workspace
// titles into SERPs if indexed.
const NOINDEX_PREFIXES = [
  '/welcome',
  '/unavailable',
  '/invite/',
  '/unsubscribe/',
  '/mcp/authorize',
  '/playground',
] as const;

const noindexAppRoutes: StartMiddleware = (event, next) => {
  const path = new URL(event.request.url).pathname;
  if (isAppPath(path) || NOINDEX_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    event.response.headers.append('X-Robots-Tag', 'noindex, nofollow');
  }
  return next();
};

export default [
  // First: it assigns + echoes the request id the whole chain (and the
  // 5xx logger) keys on — card #122's server error reporting.
  requestLogger,
  // Server-Timing next so its `total` covers the rest of the chain
  // (src/server/server-timing.ts, card #125).
  serverTiming,
  securityHeaders,
  anyBuild,
  posthogProxy,
  noindexAppRoutes,
  // Before authGuard: /_shell is not an app route (the guard's own test
  // lists it under unknown paths — it must never bounce to sign-in), and
  // the signed-out shell is exactly what the service worker precaches.
  shellRoute,
  // After the shell, which a device keeps and shows wherever it is later.
  countryGate,
  forwards,
  authGuard,
  createAPIHandler(routes),
] satisfies StartMiddleware[];
