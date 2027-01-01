// Pre-dispatch server-function configuration (pinned into the handler graph
// via `serverFunctions.serverSetup` in vite.config.ts; it loads before any
// dispatch, on the dev middleware and the production handler alike).
//
// Registering the router as the single-flight collector is what turns a
// mutation into ONE round trip: the action response carries the refreshed
// `query()` data for the page the client will show (the collector reruns
// that route's preloads on the server), and the router seeds its cache from
// the envelope instead of refetching.
import { configureServerFunctionsServer } from '@solidjs/web/server-functions/server';
import { createFlightDataCollector } from '@solidjs/router/server';

// Server-error instrumentation (card #122): production builds sanitize
// the ORIGINAL error down to "Internal Server Error" before it reaches
// logs or the wire, which made /mcp/authorize's production 500
// undiagnosable from CF logs. This hook sees the original error and
// logs it STRUCTURED (server/logger.ts): level, request id (the echoed
// X-Request-Id), route pattern, code, plus the sanitized name and stack
// — never the raw message, which can carry card text; the stack's frame
// lines are what a 500 diagnosis needs.
import { configureServerErrors, getRequestEvent } from '@solidjs/web';

import { errorCodeOf } from './lib/errors/catalogue';
import { safeErrorName, sanitizeStack } from './lib/errors/sanitize';
import { routeNameOf } from './lib/route-name';
import { serverLog } from './server/logger';

import { Router } from './router';

configureServerErrors({
  onError(error, context) {
    // Never changes the wire error (returns undefined) — logging only.
    // The hook can fire outside a request event (boot-time paths);
    // those lines carry a null request id.
    const event = getRequestEvent();
    serverLog('error', {
      request_id: event?.locals.requestId ?? null,
      route: event ? routeNameOf(new URL(event.request.url).pathname) : null,
      code: errorCodeOf(error) ?? safeErrorName(error),
      fields: {
        kind: context?.kind,
        handling: context?.handling,
        owner_path: context?.ownerPath,
        boundary_path: context?.boundaryPath,
        name: safeErrorName(error),
        stack: sanitizeStack((error as { stack?: unknown } | null | undefined)?.stack),
      },
    });
    if (event) event.locals.errorReported = true;
  },
});

configureServerFunctionsServer({
  collectFlightData: createFlightDataCollector(Router),
});
