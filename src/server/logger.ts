// The structured server logger (card #122): one JSON line per failure,
// with the fields Workers Logs can be grepped by — level, request id,
// route pattern, error code — plus allowlisted extras per call site.
// The raw error message never travels even here (it can carry card
// titles and emails); the sanitized NAME and STACK (frame lines only,
// sanitize.ts) are what a 500 diagnosis needs. The middleware below
// assigns the request id, echoes it on the response (X-Request-Id) and
// logs the 5xx paths — the id is the error ID a user report and the
// log line share (docs/runbooks/observability.md).
import type { StartMiddleware } from '@solidjs/vite-plugin';
import { getRequestEvent } from '@solidjs/web';

import { errorCodeOf } from '../lib/errors/catalogue';
import { safeErrorName, sanitizeStack } from '../lib/errors/sanitize';
import { setLogSink } from '../lib/logger';
import { routeNameOf } from '../lib/route-name';

import { sendEvents } from './events';
import { forwardServerException, runDetached } from './exceptions';
import { maybeEraseAnalytics } from './analytics-erasure';
import { maybeClearFiles } from './file-trash';
import { maybeSnapshot } from './system-snapshot';
import { recordRequest, startTrace } from './telemetry';

export type ServerLogLevel = 'info' | 'warn' | 'error';

export type ServerLogLine = {
  /** The per-request id — the X-Request-Id the middleware echoes, and
   * the error ID for server failures. */
  request_id?: string | null;
  /** The stable route PATTERN ('board', 'other', …) — never a raw path
   * with ids in it. */
  route?: string | null;
  /** The catalogue code for a catalogue raise, else the sanitized error
   * name or an `http_NNN` handle. */
  code?: string | null;
  /** Allowlisted extra context for THIS call site (kind, owner_path,
   * status…). Free text a caller has not vetted does not belong here. */
  fields?: Record<string, unknown>;
  /** False when this failure already reached PostHog with its own details. */
  report?: boolean;
};

/** Emit one structured line. Workers Logs captures console output
 * (observability.md — the server mirror); JSON keeps every field
 * greppable where the old free-form console.error string was not.
 *
 * Every error line is also mirrored to PostHog as a `$exception` event
 * (card #122) — the same request id stamps BOTH surfaces, so one error
 * id finds the log line and the event (server/exceptions.ts). The
 * forward is fire-and-forget and swallows its own failures: telemetry
 * must never turn a failing request into a second one. */
export function serverLog(level: ServerLogLevel, line: ServerLogLine): void {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    request_id: line.request_id ?? null,
    route: line.route ?? null,
    code: line.code ?? null,
    ...line.fields,
  });
  if (level === 'error') {
    console.error(payload);
    if (line.report === false) return;
    forwardServerException({
      request_id: line.request_id ?? null,
      route: line.route ?? null,
      code: line.code ?? null,
      ...line.fields,
    });
  } else if (level === 'warn') {
    console.warn(payload);
    sendEvents([
      {
        event: 'server_log',
        properties: { level, route: line.route, code: line.code, ...line.fields },
      },
    ]);
  } else console.log(payload);
}

// Failures that were caught and lived with: a push that did not go out, a slow
// read. They only reached the Workers console, which nobody searches.
setLogSink((level, scope, reason, fields) => {
  const event = getRequestEvent();
  sendEvents([
    {
      event: 'server_log',
      properties: { level, scope, reason, ...fields, request_id: event?.locals.requestId },
    },
  ]);
});

/** The code a server failure logs under: the catalogue code when the
 * raise is one, else the sanitized error name. */
export function serverErrorCodeOf(error: unknown): string {
  return errorCodeOf(error) ?? safeErrorName(error);
}

declare module '@solidjs/web' {
  interface RequestEventLocals {
    /** The per-request id the middleware assigns — the echoed
     * X-Request-Id, and the error ID for server 5xx (card #122). */
    requestId?: string;
    /** Set once the original error was reported: the 5xx answer it turns
     *  into is the same failure, not a second one. */
    errorReported?: boolean;
  }
}

/** Assign + echo the request id, and log the 5xx paths: the response
 * leg catches handled 5xx (an API route's error Response), the catch
 * leg the throw the framework turns into one. configureServerErrors'
 * onError (src/server-config.ts) adds the error's own detail under the
 * same request id. */
export const requestLogger: StartMiddleware = async (event, next) => {
  const requestId = crypto.randomUUID();
  event.locals.requestId = requestId;
  const trace = startTrace();
  event.locals.trace = trace;
  const startedAt = Date.now();
  const record = (status: number, code: string | null) =>
    recordRequest({
      request: event.request,
      requestId,
      trace,
      startedAt,
      status,
      code,
      accountId: event.locals.accountId,
      timing: event.locals.serverTiming,
    });
  // Echo BEFORE next(): the stub write survives both the page render's
  // early head commit and the server-function transport (the
  // [LATE_HEADER_WRITE] lesson, server-timing.ts).
  event.response.headers.set('X-Request-Id', requestId);
  const route = routeNameOf(new URL(event.request.url).pathname);
  try {
    const response = await next();
    if (response.status >= 500) {
      serverLog('error', {
        request_id: requestId,
        route,
        code: `http_${response.status}`,
        fields: { status: response.status },
        report: !event.locals.errorReported,
      });
    }
    record(response.status, response.status >= 500 ? `http_${response.status}` : null);
    void runDetached(maybeSnapshot());
    void runDetached(maybeEraseAnalytics());
    void runDetached(maybeClearFiles());
    return response;
  } catch (error) {
    record(500, serverErrorCodeOf(error));
    serverLog('error', {
      request_id: requestId,
      route,
      code: serverErrorCodeOf(error),
      report: !event.locals.errorReported,
      fields: {
        name: safeErrorName(error),
        stack: sanitizeStack((error as { stack?: unknown } | null | undefined)?.stack),
      },
    });
    throw error;
  }
};
