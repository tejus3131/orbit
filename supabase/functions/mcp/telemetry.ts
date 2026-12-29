// What an MCP request leaves behind (docs/runbooks/observability.md): PostHog's
// MCP analytics events, one log line and one trace. All of it is ids, names,
// codes, timings and counts. Never tool arguments, answers or error texts:
// those hold what people wrote. Without the env values (local dev) nothing is
// sent, and a failed send is swallowed: it must never fail an agent's call.
import { newSpanId, newTraceId, readTraceparent, type Span, sendRequestRecord } from './otlp.ts';
import { APP_VERSION } from './version.ts';

const POSTHOG_HOST = Deno.env.get('POSTHOG_HOST');
const POSTHOG_KEY = Deno.env.get('POSTHOG_KEY');
const APP_ENV = Deno.env.get('APP_ENV') ?? 'local';
const REGION = Deno.env.get('SB_REGION') ?? null;

/** Filled in while a request is answered, sent once it is. */
export type Trail = {
  requestId: string;
  startedAt: number;
  method: string | null;
  tool: string | null;
  /** False for a name the agent made up: it must not look like a real tool. */
  knownTool: boolean;
  op: string | null;
  userId: string | null;
  connectionId: string | null;
  workspaceIds: string[];
  /** The catalogue code of a refusal or failure, never its text. */
  code: string | null;
  rows: number | null;
  clientName: string | null;
  clientVersion: string | null;
  protocolVersion: string | null;
  /** How long the smallest query of the call took: slow together with the
   *  call means the whole database was slow, not this tool. */
  lookupMs: number | null;
  /** The call's own work, without the token lookup and the rate check. */
  workMs: number | null;
  parts: Span[];
};

/** One workspace names itself; several, or all of them, name none. */
const oneWorkspace = (trail: Trail): string | null =>
  trail.workspaceIds.length === 1 ? trail.workspaceIds[0]! : null;

const short = (value: unknown, most = 256): string | null =>
  typeof value === 'string' && value ? value.slice(0, most) : null;

export function newTrail(requestId: string, request: Request): Trail {
  return {
    requestId,
    startedAt: Date.now(),
    method: null,
    tool: null,
    knownTool: false,
    op: null,
    userId: null,
    connectionId: null,
    workspaceIds: [],
    code: null,
    rows: null,
    clientName: null,
    clientVersion: null,
    protocolVersion: short(request.headers.get('mcp-protocol-version'), 32),
    lookupMs: null,
    workMs: null,
    parts: [],
  };
}

/** Time one part of the request, so it shows inside the trace. */
export async function timed<T>(trail: Trail, name: string, work: PromiseLike<T>): Promise<T> {
  const start = Date.now();
  try {
    return await work;
  } finally {
    trail.parts.push({ name, start, end: Date.now() });
  }
}

/** The code inside a refusal's text ("Error: ORB_VALIDATION — …"). */
export const codeInText = (text: string | undefined): string =>
  /\bORB_[A-Z][A-Z_]*\b/.exec(text ?? '')?.[0] ?? 'FAILED';

/** PostHog's failure groups. */
export function errorTypeOf(code: string): string {
  if (code === 'ORB_VALIDATION') return 'validation';
  if (code === 'ORB_RATE_LIMITED') return 'rate_limited';
  if (['ORB_OUT_OF_SCOPE', 'ORB_FORBIDDEN', 'ORB_READ_ONLY'].includes(code)) return 'permission';
  return code.startsWith('ORB_') ? 'api_4xx' : 'api_5xx';
}

/** A session for one request: this server keeps none, and PostHog asks for a
 *  fresh time-ordered id (UUIDv7) in that case. */
function sessionId(now: number): string {
  const time = now.toString(16).padStart(12, '0');
  const random = crypto.randomUUID();
  return `ses_${time.slice(0, 8)}-${time.slice(8)}-7${random.slice(15)}`;
}

type Event = { event: string; properties: Record<string, unknown> };

export function eventsOf(trail: Trail, request: Request, now: number): Event[] {
  const { tool, code } = trail;
  const ms = now - trail.startedAt;
  const mcp = {
    $mcp_source: 'posthog_mcp_analytics',
    $mcp_server_name: 'orbit',
    $mcp_server_version: APP_VERSION,
    $mcp_client_name: trail.clientName,
    $mcp_client_version: trail.clientVersion,
    $mcp_protocol_version: trail.protocolVersion,
    $mcp_client_user_agent: short(request.headers.get('user-agent')),
    $mcp_vendor_client: short(request.headers.get('x-anthropic-client')),
    $session_id: sessionId(trail.startedAt),
  };
  const own = {
    connection_id: trail.connectionId,
    workspace_id: oneWorkspace(trail),
    request_id: trail.requestId,
    region: REGION,
  };
  const event = (name: string, properties: Record<string, unknown>): Event => ({
    event: name,
    properties: { ...mcp, ...own, ...properties },
  });
  if (trail.method === 'initialize') return [event('$mcp_initialize', {})];
  if (trail.method === 'tools/list') return [event('$mcp_tools_list', { $mcp_duration_ms: ms })];
  if (trail.method === 'resources/read') return [event('$mcp_resource_read', { $mcp_duration_ms: ms, $mcp_is_error: code !== null })];
  if (trail.method !== 'tools/call') return [];
  if (!trail.knownTool) return [event('$mcp_unknown_tool', { requested_tool: /^[\w.:-]{1,64}$/.test(tool ?? '') ? tool : 'other' })];
  return [
    event('$mcp_tool_call', {
      $mcp_tool_name: tool,
      $mcp_resource_name: tool,
      $mcp_duration_ms: ms,
      $mcp_is_error: code !== null,
      ...(code ? { $mcp_error_type: errorTypeOf(code), $mcp_error_message: code } : {}),
      op: trail.op,
      rows: trail.rows,
    }),
    // Orbit's own event, which the saved dashboards read. It counts the calls
    // that reached the database, as it always has.
    ...(trail.workMs === null
      ? []
      : [
          {
            event: 'mcp_tool_call',
            properties: {
              tool,
              op: trail.op,
              workspace_id: oneWorkspace(trail),
              ms: trail.workMs,
              lookup_ms: trail.lookupMs,
              region: REGION,
              ok: code === null,
              rows: trail.rows,
            },
          },
        ]),
  ];
}

/** Send what the request left behind. Call it without waiting. */
export async function sendTrail(trail: Trail, request: Request, status: number): Promise<void> {
  if (!POSTHOG_HOST || !POSTHOG_KEY) return;
  const now = Date.now();
  const caller = readTraceparent(request.headers.get('traceparent'));
  const sends: Promise<unknown>[] = [
    sendRequestRecord(
      {
        service: 'orbit-mcp',
        version: APP_VERSION,
        environment: APP_ENV,
        traceId: caller?.traceId ?? newTraceId(),
        spanId: newSpanId(),
        parentSpanId: caller?.spanId,
        root: {
          name: trail.knownTool ? `mcp ${trail.tool}` : `mcp ${trail.method ?? request.method}`,
          start: trail.startedAt,
          end: now,
          failed: status >= 500 || (trail.code !== null && errorTypeOf(trail.code) === 'api_5xx'),
          attributes: {
            request_id: trail.requestId,
            method: trail.method,
            tool: trail.knownTool ? trail.tool : null,
            op: trail.op,
            status,
            code: trail.code,
            rows: trail.rows,
            connection_id: trail.connectionId,
            workspace_id: oneWorkspace(trail),
            posthogDistinctId: trail.userId,
            client: trail.clientName ?? short(request.headers.get('user-agent')),
            region: REGION,
          },
        },
        parts: trail.parts,
        level: status >= 500 ? 'error' : trail.code || status >= 400 ? 'warn' : 'info',
      },
      { host: POSTHOG_HOST, token: POSTHOG_KEY },
    ),
  ];
  const events = trail.userId ? eventsOf(trail, request, now) : [];
  if (events.length > 0) {
    const timestamp = new Date(trail.startedAt).toISOString();
    sends.push(
      fetch(`${POSTHOG_HOST.replace(/\/+$/, '')}/batch/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          api_key: POSTHOG_KEY,
          batch: events.map(({ event, properties }) => ({
            event,
            distinct_id: trail.userId,
            timestamp,
            properties: { ...properties, app_environment: APP_ENV },
          })),
        }),
        signal: AbortSignal.timeout(2500),
      }).then((response) => response.body?.cancel()),
    );
  }
  await Promise.allSettled(sends);
}
