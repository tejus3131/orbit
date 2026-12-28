// Logs and traces for PostHog, in OpenTelemetry's JSON form (OTLP over
// HTTP). Written by hand because each side sends one record per request:
// the SDK's batching and context tracking would be most of the bundle.
// No imports, so the web server (src/server/telemetry.ts) uses this file too.

type Value = string | number | boolean | null | undefined;
export type Attributes = Record<string, Value>;

export type Span = {
  name: string;
  /** Milliseconds since the epoch. */
  start: number;
  end: number;
  attributes?: Attributes;
};

export type RequestRecord = {
  service: 'orbit-web' | 'orbit-mcp';
  version: string;
  environment: string;
  traceId: string;
  spanId: string;
  /** The caller's span, when this request is part of a longer trace. */
  parentSpanId?: string | null;
  root: Span & { failed: boolean };
  /** The slow parts inside the request. */
  parts?: Span[];
  level: 'info' | 'warn' | 'error';
};

const hex = (bytes: number): string =>
  [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

export const newTraceId = (): string => hex(16);
export const newSpanId = (): string => hex(8);

/** The trace a caller already started, from its W3C `traceparent` header. */
export function readTraceparent(header: string | null): { traceId: string; spanId: string } | null {
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(header ?? '');
  return match ? { traceId: match[1]!, spanId: match[2]! } : null;
}

export const traceparent = (traceId: string, spanId: string): string =>
  `00-${traceId}-${spanId}-01`;

// Nanoseconds as a string: they do not fit in a JavaScript number.
const nanos = (ms: number): string => `${Math.round(ms)}000000`;

const keyValues = (attributes: Attributes) =>
  Object.entries(attributes)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => ({
      key,
      value:
        typeof value === 'boolean'
          ? { boolValue: value }
          : typeof value === 'number'
            ? Number.isInteger(value)
              ? { intValue: String(value) }
              : { doubleValue: value }
            : { stringValue: String(value) },
    }));

const resourceOf = (record: RequestRecord) => ({
  attributes: keyValues({
    'service.name': record.service,
    'service.version': record.version,
    'deployment.environment.name': record.environment,
  }),
});

const SEVERITY = { info: 9, warn: 13, error: 17 };
const SERVER_KIND = 2;
const CLIENT_KIND = 3;

export function tracesBody(record: RequestRecord) {
  const { root } = record;
  return {
    resourceSpans: [
      {
        resource: resourceOf(record),
        scopeSpans: [
          {
            scope: { name: 'orbit' },
            spans: [
              {
                traceId: record.traceId,
                spanId: record.spanId,
                ...(record.parentSpanId ? { parentSpanId: record.parentSpanId } : {}),
                name: root.name,
                kind: SERVER_KIND,
                startTimeUnixNano: nanos(root.start),
                endTimeUnixNano: nanos(root.end),
                attributes: keyValues(root.attributes ?? {}),
                status: { code: root.failed ? 2 : 1 },
              },
              ...(record.parts ?? []).map((part) => ({
                traceId: record.traceId,
                spanId: newSpanId(),
                parentSpanId: record.spanId,
                name: part.name,
                kind: CLIENT_KIND,
                startTimeUnixNano: nanos(part.start),
                endTimeUnixNano: nanos(part.end),
                attributes: keyValues(part.attributes ?? {}),
                status: { code: 0 },
              })),
            ],
          },
        ],
      },
    ],
  };
}

export function logsBody(record: RequestRecord) {
  const { root } = record;
  return {
    resourceLogs: [
      {
        resource: resourceOf(record),
        scopeLogs: [
          {
            scope: { name: 'orbit' },
            logRecords: [
              {
                timeUnixNano: nanos(root.end),
                severityNumber: SEVERITY[record.level],
                severityText: record.level,
                body: { stringValue: root.name },
                attributes: keyValues({ ...root.attributes, duration_ms: root.end - root.start }),
                traceId: record.traceId,
                spanId: record.spanId,
              },
            ],
          },
        ],
      },
    ],
  };
}

/** Send one request's log line and trace. Never throws: a lost record is
 *  lost, and the request it describes is already answered. */
export async function sendRequestRecord(
  record: RequestRecord,
  target: { host: string; token: string },
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<void> {
  const host = target.host.replace(/\/+$/, '');
  const post = (path: string, body: unknown) =>
    (options.fetchImpl ?? fetch)(`${host}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${target.token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? 2500),
    }).then((response) => response.body?.cancel());
  await Promise.allSettled([
    post('/i/v1/logs', logsBody(record)),
    post('/i/v1/traces', tracesBody(record)),
  ]);
}
