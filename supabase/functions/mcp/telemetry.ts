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
  /** They said yes to being recorded: only then is a call linked to them, and
   *  to the board and card it was about (ADR-0044). */
  recorded: boolean;
  boardId: string | null;
  cardId: string | null;
  /** The names of the options the agent used, never their values. */
  options: string[];
  connectionId: string | null;
  workspaceIds: string[];
  /** The one this call named, once it is known to be the connection's. */
  workspaceId: string | null;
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
  /** How much the agent has to read: the size of the answer, never the answer. */
  answerChars: number | null;
  /** What broke, when Orbit broke: the kind of error and where. */
  crash: { name: string; stack: string | null } | null;
  parts: Span[];
};

/** The workspace a call was about: the one it named, or the only one the
 *  connection has. Several, with none named, name none. */
const oneWorkspace = (trail: Trail): string | null =>
  trail.workspaceId ?? (trail.workspaceIds.length === 1 ? trail.workspaceIds[0]! : null);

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
    recorded: false,
    boardId: null,
    cardId: null,
    options: [],
    connectionId: null,
    workspaceIds: [],
    workspaceId: null,
    code: null,
    rows: null,
    clientName: null,
    clientVersion: null,
    protocolVersion: short(request.headers.get('mcp-protocol-version'), 32),
    lookupMs: null,
    workMs: null,
    answerChars: null,
    crash: null,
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

/** Refusals before a tool runs. The caller's to fix, so not our failure. */
const CALLER_CODES = ['NO_TOKEN', 'UNKNOWN_TOKEN', 'PARSE_ERROR', 'UNKNOWN_METHOD', 'UNKNOWN_TOOL', 'UNKNOWN_RESOURCE'];

/** PostHog's failure groups. */
export function errorTypeOf(code: string): string {
  if (CALLER_CODES.includes(code) || code.startsWith('OAUTH_')) return 'api_4xx';
  if (code === 'ORB_VALIDATION') return 'validation';
  if (code === 'ORB_RATE_LIMITED') return 'rate_limited';
  if (['ORB_OUT_OF_SCOPE', 'ORB_FORBIDDEN', 'ORB_READ_ONLY'].includes(code)) return 'permission';
  return code.startsWith('ORB_') ? 'api_4xx' : 'api_5xx';
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Note the workspace a call or its answer names. One the connection does not
 *  have is left out: an agent can write anything there. */
export function noteWorkspace(trail: Trail, value: unknown): void {
  if (typeof value !== 'string' || !UUID.test(value)) return;
  if (trail.workspaceIds.length > 0 && !trail.workspaceIds.includes(value)) return;
  trail.workspaceId ??= value;
}

/** The account's answer, as the token lookup reads it. Anything unclear is a no. */
export function recordedOf(account: unknown): boolean {
  const first = (value: unknown) => (Array.isArray(value) ? value[0] : value) as Record<string, unknown> | null | undefined;
  return first(first(account)?.account_consents)?.tracking === true;
}

/** Note what a call was about: ids and names of options, never what they say. */
export function noteCall(trail: Trail, schema: Record<string, unknown>, args: Record<string, unknown>): void {
  noteWorkspace(trail, args.workspace_id);
  const id = (value: unknown) => (typeof value === 'string' && UUID.test(value) ? value : null);
  trail.boardId = id(args.board_id);
  trail.cardId = id(args.card_id);
  trail.options = Object.keys(args).filter((name) => Object.hasOwn((schema.properties ?? {}) as object, name)).sort();
}

/** Steps of connecting an agent: before them there is no account to name. */
const CONNECT_STEPS = ['oauth/register', 'oauth/token'];

/** A crash or database failure in PostHog's error list: its kind, code and
 *  place, never its message. */
function exceptionOf(trail: Trail): Record<string, unknown> {
  const frames = [...(trail.crash?.stack ?? '').matchAll(/^\s*at\s+(?:(.+?)\s+\()?(\S+?):(\d+):(\d+)\)?$/gm)]
    .slice(0, 20)
    .map(([, name, filename, line, column]) => ({
      platform: 'node:javascript',
      function: name ?? '?',
      filename: filename!.split('?')[0],
      lineno: Number(line),
      colno: Number(column),
      in_app: !/^(?:ext|node):|esm\.sh/.test(filename!),
    }))
    .reverse();
  return {
    $exception_list: [
      {
        type: trail.crash?.name ?? trail.code,
        mechanism: { handled: true, type: 'generic', synthetic: false, exception_id: 0 },
        ...(frames.length > 0 ? { stacktrace: { type: 'raw', frames } } : {}),
      },
    ],
    $exception_level: 'error',
    $exception_fingerprint: ['mcp', trail.tool ?? trail.method ?? 'request', trail.code ?? 'crash'].join(':'),
    source: 'mcp',
    route: 'mcp',
    tool: trail.knownTool ? trail.tool : null,
    code: trail.code,
    error_id: trail.requestId,
  };
}

const SESSION_MS = 30 * 60_000;

/** The session of a call. This server keeps none, so one connection's calls
 *  within the same half hour count as one: that is what shows which tools an
 *  agent used, and in what order. PostHog wants a time-ordered id (UUIDv7):
 *  the time is the half hour's, the rest is the connection's own id. */
function sessionId(trail: Trail): string {
  const start = trail.startedAt - (trail.startedAt % SESSION_MS);
  const time = start.toString(16).padStart(12, '0');
  const rest = trail.connectionId ?? crypto.randomUUID();
  return `ses_${time.slice(0, 8)}-${time.slice(8)}-7${rest.slice(15)}`;
}

const METHOD = /^[\w./-]{1,64}$/;

type Event = { event: string; properties: Record<string, unknown> };

export function eventsOf(trail: Trail, request: Request, now: number, status = 200): Event[] {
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
    $session_id: sessionId(trail),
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
  const broke = status >= 500 || (code !== null && errorTypeOf(code) === 'api_5xx');
  const failure = broke ? [event('$exception', exceptionOf(trail))] : [];
  if (CONNECT_STEPS.includes(trail.method ?? '')) {
    return [...failure, event('mcp_connect_step', { step: trail.method, ok: code === null, code, status, ms })];
  }
  // Nobody to name: a missing, unknown or revoked token.
  if (!trail.userId) return [...failure, event('mcp_refused', { code, status })];
  if (trail.method === 'initialize') return [...failure, event('$mcp_initialize', {})];
  if (trail.method === 'tools/list') return [...failure, event('$mcp_tools_list', { $mcp_duration_ms: ms })];
  if (trail.method === 'resources/read') return [...failure, event('$mcp_resource_read', { $mcp_duration_ms: ms, $mcp_is_error: code !== null })];
  if (trail.method !== 'tools/call') {
    // What agents ask of the protocol that this server does not answer.
    return code === 'UNKNOWN_METHOD' ? [event('mcp_unknown_method', { method: METHOD.test(trail.method ?? '') ? trail.method : 'other' })] : failure;
  }
  if (!trail.knownTool) return [event('$mcp_unknown_tool', { requested_tool: /^[\w.:-]{1,64}$/.test(tool ?? '') ? tool : 'other' })];
  return [
    ...failure,
    event('$mcp_tool_call', {
      $mcp_tool_name: tool,
      $mcp_resource_name: tool,
      $mcp_duration_ms: ms,
      $mcp_is_error: code !== null,
      ...(code ? { $mcp_error_type: errorTypeOf(code), $mcp_error_message: code } : {}),
      op: trail.op,
      rows: trail.rows,
      answer_chars: trail.answerChars,
      lookup_ms: trail.lookupMs,
      work_ms: trail.workMs,
      ...(trail.recorded ? { board_id: trail.boardId, card_id: trail.cardId, options: trail.options } : {}),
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

/** A newer app asking what this server speaks is not a problem to look at:
 *  it was most of the warnings, and hid the real ones. */
function levelOf(trail: Trail, status: number): 'info' | 'warn' | 'error' {
  if (status >= 500 || (trail.code && errorTypeOf(trail.code) === 'api_5xx')) return 'error';
  if (trail.code === 'UNKNOWN_METHOD') return 'info';
  return trail.code || status >= 400 ? 'warn' : 'info';
}

/** Send what the request left behind. Call it without waiting. */
export async function sendTrail(trail: Trail, request: Request, status: number, withEvents = true): Promise<void> {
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
            answer_chars: trail.answerChars,
            connection_id: trail.connectionId,
            workspace_id: oneWorkspace(trail),
            posthogDistinctId: trail.userId,
            client_version: trail.clientVersion,
            client: trail.clientName ?? short(request.headers.get('user-agent')),
            region: REGION,
          },
        },
        parts: trail.parts,
        level: levelOf(trail, status),
      },
      { host: POSTHOG_HOST, token: POSTHOG_KEY },
    ),
  ];
  const events = withEvents ? eventsOf(trail, request, now, status) : [];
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
            // Without their yes a call belongs to a connection, not to a person.
            distinct_id: (trail.recorded ? trail.userId : trail.connectionId) ?? 'orbit-server',
            timestamp,
            properties: {
              ...properties,
              app_environment: APP_ENV,
              ...(trail.recorded ? {} : { $process_person_profile: false }),
            },
          })),
        }),
        signal: AbortSignal.timeout(2500),
      }).then((response) => response.body?.cancel()),
    );
  }
  await Promise.allSettled(sends);
}
