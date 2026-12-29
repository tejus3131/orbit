// One log line and one trace per request, sent to PostHog
// (docs/runbooks/observability.md). Names, codes and timings only: the route
// pattern, never the path with its ids, and never what the request carried.
import { getRequestEvent } from '@solidjs/web';
import { env } from 'virtual:solid-env/server';

import {
  newSpanId,
  newTraceId,
  sendRequestRecord,
  traceparent,
  type RequestRecord,
} from '../../supabase/functions/mcp/otlp';
import { routeNameOf } from '../lib/route-name';
import { APP_VERSION } from '../lib/version';

import { runDetached } from './exceptions';

declare module '@solidjs/web' {
  interface RequestEventLocals {
    /** This request's place in its trace, for the calls it makes. */
    trace?: { traceId: string; spanId: string };
  }
}

/** The visitor's analytics id, which the browser adds once they agreed to be
 *  recorded, so a line here opens the session it belongs to. */
function visitorOf(headers: Headers, name: string): string | null {
  const id = headers.get(name) ?? '';
  return /^[\w-]{8,64}$/.test(id) ? id : null;
}

/** Telemetry's own traffic, and the check every open tab makes all day. */
const QUIET = ['/ingest/', '/api/health', '/_shell'];

export function startTrace(): { traceId: string; spanId: string } {
  return { traceId: newTraceId(), spanId: newSpanId() };
}

/** The header that makes the MCP function's trace a part of this one. */
export function currentTraceparent(): string | null {
  const trace = getRequestEvent()?.locals.trace;
  return trace ? traceparent(trace.traceId, trace.spanId) : null;
}

/** `/_server/src%2Flib%2Fboards.ts%23getBoards` is `getBoards`. */
function serverFunctionOf(pathname: string): string | null {
  if (!pathname.startsWith('/_server/')) return null;
  return /(?:#|%23)([\w$]{1,64})/i.exec(pathname)?.[1] ?? 'unknown';
}

export type AnsweredRequest = {
  request: Request;
  requestId: string;
  trace: { traceId: string; spanId: string };
  startedAt: number;
  status: number;
  code: string | null;
  timing?: { authMs: number; dbMs: number; trips: number; parts: RequestRecord['parts'] };
};

export function requestRecordOf(answered: AnsweredRequest, now: number): RequestRecord | null {
  const { pathname } = new URL(answered.request.url);
  if (QUIET.some((path) => pathname.startsWith(path))) return null;
  const { method, headers } = answered.request;
  const call = serverFunctionOf(pathname);
  const route = pathname.startsWith('/api/mcp') ? 'mcp' : routeNameOf(pathname);
  const { status, timing } = answered;
  return {
    service: 'orbit-web',
    version: import.meta.env?.VITE_RELEASE ?? APP_VERSION,
    environment: import.meta.env?.VITE_APP_ENV ?? 'local',
    ...answered.trace,
    root: {
      name: `${method} ${call ?? route}`,
      start: answered.startedAt,
      end: now,
      failed: status >= 500,
      attributes: {
        request_id: answered.requestId,
        'http.request.method': method,
        'http.response.status_code': status,
        route,
        server_function: call,
        code: answered.code,
        auth_ms: timing?.authMs,
        db_ms: timing?.dbMs,
        round_trips: timing?.trips,
        country: headers.get('cf-ipcountry'),
        posthogDistinctId: visitorOf(headers, 'x-posthog-distinct-id'),
        sessionId: visitorOf(headers, 'x-posthog-session-id'),
      },
    },
    parts: timing?.parts,
    level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
  };
}

/** Send it once the answer is on its way. Never throws, never waits. */
export function recordRequest(answered: AnsweredRequest): void {
  const host = env.POSTHOG_HOST;
  const token = env.POSTHOG_KEY;
  if (!host || !token) return;
  const record = requestRecordOf(answered, Date.now());
  if (record) void runDetached(sendRequestRecord(record, { host, token }));
}
