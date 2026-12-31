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

import { requestRecordOf, serverCallOf, startTrace } from './telemetry';
import { partNameOf } from './server-timing';
import { snapshotEvents } from './system-snapshot';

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

  it("knows a function by the build's own name for it", () => {
    const record = requestRecordOf(answered('/_server/createWorkspace-3732003a'), 1_050)!;
    expect(record.root.name).toBe('POST createWorkspace');
  });

  it('names a round trip by table or function, never by its filter', () => {
    expect(partNameOf('https://x.co/rest/v1/boards?id=eq.1&name=eq.Salaries')).toBe('db boards');
    expect(partNameOf('https://x.co/rest/v1/rpc/get_board')).toBe('db rpc get_board');
    expect(partNameOf('https://x.co/auth/v1/user')).toBe('auth user');
    expect(partNameOf('https://x.co/storage/v1/object/avatars/ann.png')).toBe('supabase storage');
  });

  it('is kept for a year when it failed or was slow, else one in ten, and never says whose', () => {
    const keep = (status: number, end: number, random: number) => {
      const request = { ...answered('/home', status), accountId: BOARD };
      return serverCallOf(request, requestRecordOf(request, end)!, () => random);
    };
    expect(keep(200, 1_050, 0.5)).toBeNull();
    expect(keep(200, 1_050, 0.05)!.properties).toMatchObject({ weight: 10, ok: true });
    expect(keep(500, 1_050, 0.5)!.properties).toMatchObject({ weight: 1, ok: false });
    expect(keep(200, 3_000, 0.5)!.properties).toMatchObject({ weight: 1, slow: true });
    expect(JSON.stringify(keep(500, 1_050, 0.5))).not.toContain(BOARD);
  });

  it('says whose only when that account said yes, not another one on the same browser', () => {
    const callOf = (cookie: string) => {
      const base = answered('/home', 500);
      const request = new Request(base.request.url, { headers: { cookie } });
      const own = { ...base, request, accountId: BOARD };
      return serverCallOf(own, requestRecordOf(own, 1_050)!);
    };
    expect(callOf(`ob_rec=${BOARD}; ob_ws=${BOARD}`)).toMatchObject({
      accountId: BOARD,
      properties: { workspace_id: BOARD },
    });
    expect(callOf('ob_rec=5eed0000-0000-4000-8000-000000000002')!.accountId).toBeNull();
    expect(callOf('')!.accountId).toBeNull();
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

describe('the hourly numbers', () => {
  it('become one event of totals and one for each table, job, query and workspace', () => {
    const events = snapshotEvents({
      totals: { cards_open: 4 },
      last_24h: { people_active: 2, changes_by_kind: { 'card.created': 3 } },
      database: { size_bytes: 9 },
      tables: [{ name: 'cards' }],
      jobs: [{ name: 'purge' }],
      queries: [{ target: 'cards' }],
      workspaces: [{ people: 1 }],
    });
    expect(events.map(({ event }) => event)).toEqual([
      'system_snapshot',
      'db_table_size',
      'db_job',
      'db_query',
      'workspace_snapshot',
    ]);
    expect(events[0]!.properties).toEqual({
      total_cards_open: 4,
      day_people_active: 2,
      db_size_bytes: 9,
      changes_by_kind: { 'card.created': 3 },
    });
  });
});

describe('an MCP request', () => {
  const CONNECTION = '1f2e3d4c-0000-4000-8000-0000000000c1';
  // Loaded through a name the type checker does not follow: that file is
  // Deno's, and `deno check` covers it (pnpm check:functions).
  const EDGE = '../../supabase/functions/mcp/telemetry';
  type Event = { event: string; properties: Record<string, unknown> };
  let mcp: {
    newTrail(id: string, request: Request): object;
    eventsOf(trail: object, request: Request, now: number, status?: number): Event[];
    noteWorkspace(trail: object, value: unknown): void;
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
    userId: 'user-1',
    connectionId: CONNECTION,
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

  it('calls of one connection in the same half hour are one session', () => {
    const session = (startedAt: number, connectionId = CONNECTION) =>
      mcp.eventsOf(call({ startedAt, connectionId }), request, startedAt)[0]!.properties
        .$session_id;
    expect(session(60_000)).toBe(session(20 * 60_000));
    expect(session(60_000)).not.toBe(session(40 * 60_000));
    expect(session(60_000)).not.toBe(session(60_000, BOARD));
  });

  it('names a workspace only when the connection has it', () => {
    const trail = call({ workspaceIds: [BOARD, CONNECTION] }) as { workspaceId?: string };
    mcp.noteWorkspace(trail, '1f2e3d4c-0000-4000-8000-0000000000ff');
    mcp.noteWorkspace(trail, 'Salaries');
    expect(trail.workspaceId).toBeNull();
    mcp.noteWorkspace(trail, BOARD);
    expect(trail.workspaceId).toBe(BOARD);
  });

  it('a stranger is counted, not named', () => {
    const events = mcp.eventsOf(
      call({ userId: null, connectionId: null, code: 'UNKNOWN_TOKEN' }),
      request,
      1_050,
      401,
    );
    expect(events).toMatchObject([{ event: 'mcp_refused', properties: { code: 'UNKNOWN_TOKEN' } }]);
  });

  it('each step of connecting an agent says whether it worked', () => {
    const step = call({ userId: null, method: 'oauth/token', code: 'OAUTH_INVALID_GRANT' });
    expect(mcp.eventsOf(step, request, 1_050, 400)).toMatchObject([
      { event: 'mcp_connect_step', properties: { step: 'oauth/token', ok: false } },
    ]);
  });

  it('a crash reaches the error list with its place and without its message', () => {
    const crash = new TypeError('cannot read Salaries');
    crash.stack = 'TypeError: cannot read Salaries\n    at run (file:///mcp/http.ts:10:5)';
    const events = mcp.eventsOf(call({ crash, code: 'CRASH' }), request, 1_050, 500);
    expect(events[0]).toMatchObject({
      event: '$exception',
      properties: { $exception_list: [{ type: 'TypeError' }] },
    });
    expect(JSON.stringify(events)).toContain('http.ts');
    expect(JSON.stringify(events)).not.toContain('Salaries');
  });
});
