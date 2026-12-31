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

import { sendEvents, type ServerEvent } from './events';
import { runDetached } from './exceptions';
import { isRecorded } from './recorded';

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

/** The function's own name out of its address. A build writes
 *  `/_server/data/getBoards-1a2b3c`, development `…boards.ts%23getBoards`. */
export function serverFunctionOf(pathname: string): string | null {
  if (!pathname.startsWith('/_server/')) return null;
  const last = pathname.split('/').at(-1) ?? '';
  const name =
    /(?:#|%23)([\w$]{1,64})/i.exec(last)?.[1] ?? /^([\w$]{1,64})-[0-9a-f]{6,}$/i.exec(last)?.[1];
  return name ?? 'unknown';
}

export type AnsweredRequest = {
  request: Request;
  requestId: string;
  trace: { traceId: string; spanId: string };
  startedAt: number;
  status: number;
  code: string | null;
  accountId?: string | null;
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
        account_id: answered.accountId,
        posthogDistinctId: visitorOf(headers, 'x-posthog-distinct-id'),
        sessionId: visitorOf(headers, 'x-posthog-session-id'),
      },
    },
    parts: timing?.parts,
    level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
  };
}

const workspaceOf = (request: Request): string | null =>
  /(?:^|;\s*)ob_ws=([0-9a-f-]{36})/.exec(request.headers.get('cookie') ?? '')?.[1] ?? null;

const SLOW_MS = 1_000;
/** One in this many ordinary calls is kept as an event. Counting them all would
 *  use up the month's free events as Orbit grows. */
const KEEP_ONE_IN = 10;

/** The part of a request worth keeping for a year. Every failed or slow call,
 *  and a sample of the rest: `weight` is how many calls the event stands for,
 *  so a sum of it is the number of calls. */
export function serverCallOf(
  answered: AnsweredRequest,
  record: RequestRecord,
  random: () => number = Math.random,
): ServerEvent | null {
  const { route, server_function: call } = record.root.attributes ?? {};
  // The MCP function sends an event for each of its own calls.
  if (route === 'mcp') return null;
  const ms = record.root.end - record.root.start;
  const exact = answered.status >= 400 || ms >= SLOW_MS;
  if (!exact && random() * KEEP_ONE_IN >= 1) return null;
  const recorded = isRecorded(answered.request, answered.accountId);
  return {
    event: 'server_call',
    accountId: recorded ? answered.accountId : null,
    properties: {
      ...(recorded ? { workspace_id: workspaceOf(answered.request) } : {}),
      route,
      server_function: call,
      method: answered.request.method,
      status: answered.status,
      ok: answered.status < 400,
      code: answered.code,
      ms,
      auth_ms: answered.timing?.authMs ?? null,
      db_ms: answered.timing?.dbMs ?? null,
      round_trips: answered.timing?.trips ?? null,
      slow: ms >= SLOW_MS,
      weight: exact ? 1 : KEEP_ONE_IN,
      request_id: answered.requestId,
      trace_id: answered.trace.traceId,
    },
  };
}

/** Send it once the answer is on its way. Never throws, never waits. */
export function recordRequest(answered: AnsweredRequest): void {
  const host = env.POSTHOG_HOST;
  const token = env.POSTHOG_KEY;
  if (!host || !token) return;
  const record = requestRecordOf(answered, Date.now());
  if (!record) return;
  void runDetached(sendRequestRecord(record, { host, token }));
  const call = serverCallOf(answered, record);
  if (call) sendEvents([call]);
}
