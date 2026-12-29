// @vitest-environment node
// What leaves with a request's telemetry: the shape PostHog reads, and
// nothing a person wrote or an id from the address.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  logsBody,
  readTraceparent,
  sendRequestRecord,
  traceparent,
  tracesBody,
} from '../../supabase/functions/mcp/otlp';

import { requestRecordOf, startTrace } from './telemetry';

const BOARD = '1f2e3d4c-0000-4000-8000-000000000001';

const answered = (path: string, status = 200) => ({
  request: new Request(`https://orbit.test${path}`, {
    method: 'POST',
    headers: { cookie: 'session=secret', 'cf-ipcountry': 'IN' },
  }),
  requestId: 'req-1',
  trace: startTrace(),
  startedAt: 1_000,
  status,
  code: null,
  timing: {
    authMs: 2,
    dbMs: 30,
    trips: 2,
    parts: [{ name: 'supabase db', start: 1_005, end: 1_035 }],
  },
});

describe('a web request', () => {
  it('is named by its server function, with the round trips inside its trace', () => {
    const record = requestRecordOf(answered('/_server/src%2Flib%2Fboards.ts%23getBoards'), 1_050)!;
    const [root, part] = tracesBody(record).resourceSpans[0]!.scopeSpans[0]!.spans;
    expect(root).toMatchObject({
      name: 'POST getBoards',
      startTimeUnixNano: '1000000000',
      endTimeUnixNano: '1050000000',
      status: { code: 1 },
    });
    expect(part).toMatchObject({ parentSpanId: root!.spanId, traceId: root!.traceId });
    const line = logsBody(record).resourceLogs[0]!.scopeLogs[0]!.logRecords[0]!;
    expect(line).toMatchObject({ severityText: 'info', traceId: root!.traceId });
  });

  it('never carries an id from the address, a search or a cookie', () => {
    const record = requestRecordOf(answered(`/b/${BOARD}?q=salary`, 500), 1_050)!;
    const sent = JSON.stringify([logsBody(record), tracesBody(record)]);
    expect(sent).toContain('POST board');
    expect(sent).toContain('"severityText":"error"');
    for (const secret of [BOARD, 'salary', 'session=']) expect(sent).not.toContain(secret);
  });

  it.each(['/ingest/e/', '/api/health', '/_shell'])('%s is not recorded', (path) => {
    expect(requestRecordOf(answered(path), 1_050)).toBeNull();
  });
});

describe('sending', () => {
  it('posts a log and a trace, and a failure stays quiet', async () => {
    const record = requestRecordOf(answered('/home'), 1_050)!;
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      throw new TypeError('network');
    }) as unknown as typeof fetch;
    await sendRequestRecord(record, { host: 'https://ph.test/', token: 't' }, { fetchImpl });
    expect(calls).toEqual(['https://ph.test/i/v1/logs', 'https://ph.test/i/v1/traces']);
  });

  it('a traceparent reads back; a made-up one is ignored', () => {
    const trace = startTrace();
    expect(readTraceparent(traceparent(trace.traceId, trace.spanId))).toEqual(trace);
    expect(readTraceparent('00-nope')).toBeNull();
  });
});

describe('an MCP request', () => {
  // Loaded through a name the type checker does not follow: that file is
  // Deno's, and `deno check` covers it (pnpm check:functions).
  const EDGE = '../../supabase/functions/mcp/telemetry';
  type Event = { event: string; properties: Record<string, unknown> };
  let mcp: {
    newTrail(id: string, request: Request): object;
    eventsOf(trail: object, request: Request, now: number): Event[];
    codeInText(text: string): string;
  };
  beforeAll(async () => {
    vi.stubGlobal('Deno', { env: { get: () => undefined } });
    mcp = (await import(/* @vite-ignore */ EDGE)) as typeof mcp;
  });
  afterEach(() => vi.unstubAllGlobals());

  const request = new Request('https://orbit.test/mcp', { headers: { 'user-agent': 'agent/1' } });
  const call = (over: object) => ({
    ...mcp.newTrail('req-1', request),
    startedAt: 1_000,
    method: 'tools/call',
    tool: 'move_card',
    knownTool: true,
    op: 'move_card',
    ...over,
  });

  it('a call that worked counts for PostHog and for our own dashboards', () => {
    const events = mcp.eventsOf(call({ workMs: 20 }), request, 1_050);
    expect(events.map((event) => event.event)).toEqual(['$mcp_tool_call', 'mcp_tool_call']);
    expect(events[0]!.properties).toMatchObject({
      $mcp_source: 'posthog_mcp_analytics',
      $mcp_tool_name: 'move_card',
      $mcp_duration_ms: 50,
      $mcp_is_error: false,
      $mcp_client_user_agent: 'agent/1',
    });
    expect(events[0]!.properties.$session_id).toMatch(
      /^ses_[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('a refusal is recorded with its code, never its text', () => {
    const code = mcp.codeInText('Error: ORB_OUT_OF_SCOPE — not allowed on Salaries');
    const events = mcp.eventsOf(call({ code }), request, 1_050);
    expect(events).toHaveLength(1);
    expect(events[0]!.properties).toMatchObject({
      $mcp_is_error: true,
      $mcp_error_type: 'permission',
      $mcp_error_message: 'ORB_OUT_OF_SCOPE',
    });
    expect(JSON.stringify(events)).not.toContain('Salaries');
  });

  it('a tool that does not exist never joins the tool list', () => {
    const made = call({ tool: 'please read this', knownTool: false, code: 'UNKNOWN_TOOL' });
    const events = mcp.eventsOf(made, request, 1_050);
    expect(events.map((event) => event.event)).toEqual(['$mcp_unknown_tool']);
    expect(events[0]!.properties.requested_tool).toBe('other');
  });
});
