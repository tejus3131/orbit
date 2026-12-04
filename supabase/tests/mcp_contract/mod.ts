// MCP contract suite runner (card #156) — every tool in the registry,
// called through the served edge function against the local stack.
//
// Run it with `pnpm test:mcp` (the orchestrator starts
// `supabase functions serve mcp` for you), or point an already-running
// serve at it with `deno run -A supabase/tests/mcp_contract/mod.ts`.
// Outside CI it skips (visible, exit 0) when the stack or the served
// function is not reachable. In CI that is a failure: a skipped suite
// must never read as a green one.
//
// What runs:
//   1. protocol cases — initialize round-trip, auth failures, JSON-RPC
//      error codes, notification semantics
//   2. tools/list snapshots per permission set (snapshots.ts)
//   3. per-tool contract cases (cases.ts): happy + invalid + scope for
//      every tool in the registry, plus the coverage check
import { CASES, ALL_TOOLS, assertTableCoversRegistry } from './cases.ts';
import { SNAPSHOTS, assertToolEntryWellFormed } from './snapshots.ts';
import {
  callTool,
  rpc,
  seedWorld,
  stackReachable,
  teardownWorld,
  tokens,
  toolsList,
  world,
  type ToolResult,
} from './harness.ts';

type CaseOutcome = 'pass' | 'fail' | 'expected-failure' | 'expected-failure-passed';

const results: { group: string; name: string; outcome: CaseOutcome; detail?: string }[] = [];
let failed = 0;

function record(group: string, name: string, outcome: CaseOutcome, detail?: string): void {
  results.push({ group, name, outcome, detail });
  if (outcome === 'fail') failed++;
}

async function run(group: string, name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    record(group, name, 'pass');
  } catch (err) {
    record(group, name, 'fail', err instanceof Error ? err.message : String(err));
  }
}

// ── 1. protocol cases ────────────────────────────────────────────────────────

async function protocolCases(): Promise<void> {
  const group = 'protocol';

  await run(group, 'initialize echoes a supported protocol version + server info', async () => {
    const { body } = await rpc(tokens.all!, 'initialize', { protocolVersion: '2025-06-18' });
    const result = body.result as
      | {
          protocolVersion?: string;
          serverInfo?: { name?: string };
          capabilities?: Record<string, unknown>;
        }
      | undefined;
    if (result?.protocolVersion !== '2025-06-18')
      throw new Error(`initialize echoed ${result?.protocolVersion}`);
    if (result?.serverInfo?.name !== 'orbit') throw new Error('serverInfo.name should be orbit');
    if (!result?.capabilities?.tools) throw new Error('capabilities.tools missing');
  });

  await run(group, 'initialize falls back to the newest version for an unknown one', async () => {
    const { body } = await rpc(tokens.all!, 'initialize', { protocolVersion: '1999-01-01' });
    const result = body.result as { protocolVersion?: string } | undefined;
    if (result?.protocolVersion !== '2025-11-25') {
      throw new Error(`expected fallback 2025-11-25, got ${result?.protocolVersion}`);
    }
  });

  await run(group, 'missing token → 401 with the -32001 shape', async () => {
    const { status, body } = await rpc(null, 'tools/list');
    if (status !== 401) throw new Error(`expected 401, got ${status}`);
    const error = body.error as { code?: number } | undefined;
    if (error?.code !== -32001) throw new Error(`expected -32001, got ${JSON.stringify(body)}`);
  });

  await run(group, 'unknown token → 401 invalid_token', async () => {
    const { status, body } = await rpc('orb_contract_unknown_token_value', 'tools/list');
    if (status !== 401) throw new Error(`expected 401, got ${status}`);
    const error = body.error as { code?: number } | undefined;
    if (error?.code !== -32001) throw new Error(`expected -32001, got ${JSON.stringify(body)}`);
  });

  await run(group, 'unknown JSON-RPC method → -32601', async () => {
    const { body } = await rpc(tokens.all!, 'resources/list');
    const error = body.error as { code?: number } | undefined;
    if (error?.code !== -32601) throw new Error(`expected -32601, got ${JSON.stringify(body)}`);
  });

  await run(group, 'unknown tool → -32602', async () => {
    const { body } = await rpc(tokens.all!, 'tools/call', { name: 'not_a_tool', arguments: {} });
    const error = body.error as { code?: number } | undefined;
    if (error?.code !== -32602) throw new Error(`expected -32602, got ${JSON.stringify(body)}`);
  });

  await run(group, 'malformed JSON → parse error', async () => {
    const { body } = await rpc(tokens.all!, 'initialize', undefined, '{not json');
    const error = body.error as { code?: number } | undefined;
    if (error?.code !== -32700) throw new Error(`expected -32700, got ${JSON.stringify(body)}`);
  });

  await run(group, 'a notification (no id) is accepted silently (202)', async () => {
    const res = await fetch(
      (Deno.env.get('SUPABASE_URL') ?? 'http://127.0.0.1:54321').replace(/\/+$/, '') +
        '/functions/v1/mcp',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.all}` },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      },
    );
    if (res.status !== 202) throw new Error(`expected 202, got ${res.status}`);
  });
}

// ── 2. tools/list snapshots ─────────────────────────────────────────────────

async function snapshotCases(): Promise<void> {
  const group = 'tools/list snapshot';
  for (const [tokenName, expected] of Object.entries(SNAPSHOTS)) {
    await run(group, `${tokenName} connection delivers its pinned tool surface`, async () => {
      const delivered = await toolsList(tokens[tokenName]!);
      const names = delivered.map((t) => t.name as string);
      const mismatch = names.length !== expected.length || names.some((n, i) => n !== expected[i]);
      if (mismatch) {
        throw new Error(
          `delivered surface changed — review required:\n  expected: ${JSON.stringify(expected)}\n  delivered: ${JSON.stringify(names)}`,
        );
      }
      for (const tool of delivered) {
        const problem = assertToolEntryWellFormed(tool);
        if (problem) throw new Error(problem);
      }
    });
  }
}

// ── 3. per-tool contract cases ──────────────────────────────────────────────

function runErrorCase(
  group: string,
  tool: string,
  kind: 'invalid' | 'scope',
  case_: {
    args: () => Record<string, unknown>;
    code: string;
    token?: string;
    expectedFailure?: string;
  },
): Promise<void> {
  const name = `${tool} ${kind}: ORB_${case_.code}`;
  const token = tokens[case_.token ?? 'all']!;
  return (async () => {
    const result = await callTool(token, tool, case_.args());
    try {
      expectError(result, case_.code);
    } catch (err) {
      if (case_.expectedFailure) {
        // The documented gap: record it, don't fail the suite.
        record(group, name, 'expected-failure', case_.expectedFailure);
        return;
      }
      throw err;
    }
    if (case_.expectedFailure) {
      // The gap healed itself — surface it so the case is tightened.
      record(group, name, 'expected-failure-passed', case_.expectedFailure);
      return;
    }
    record(group, name, 'pass');
  })().catch((err) => {
    if (case_.expectedFailure) {
      record(group, name, 'expected-failure', case_.expectedFailure);
    } else {
      record(group, name, 'fail', err instanceof Error ? err.message : String(err));
    }
  });
}

function expectError(result: ToolResult, code: string): void {
  if (!result.isError) throw new Error(`expected an error, got: ${result.text.slice(0, 160)}`);
  if (!result.text.includes(`ORB_${code}`)) {
    throw new Error(`expected ORB_${code}, got: ${result.text.slice(0, 160)}`);
  }
}

async function toolCases(): Promise<void> {
  const group = 'tools';
  for (const tool of ALL_TOOLS) {
    const cases = CASES[tool];
    if (!cases) continue; // the coverage check below reports it.

    await run(group, `${tool} happy: valid input, output shape`, async () => {
      const result = await callTool(tokens.all!, tool, cases.happy.args());
      if (cases.happy.error) {
        expectError(result, cases.happy.error.replace(/^ORB_/, ''));
        return;
      }
      if (result.isError) throw new Error(`happy path errored: ${result.text.slice(0, 160)}`);
      cases.happy.check?.(result.data ?? {});
    });

    await runErrorCase(group, tool, 'invalid', cases.invalid);
    await runErrorCase(group, tool, 'scope', cases.scope);
  }

  // #225: the comment body cap is the database's 4,000 (the schema used
  // to cap agents at 2,000), and the boundary REFUSES what the SQL ops
  // would silently cut — the same shape the catalogue raises.
  await run(group, 'add_comment accepts a 4,000-character body', async () => {
    const result = await callTool(tokens.all!, 'add_comment', {
      card_id: world.card,
      body: 'x'.repeat(4000),
    });
    if (result.isError) throw new Error(`4,000-char body refused: ${result.text.slice(0, 160)}`);
  });
  await run(group, 'add_comment invalid: over-cap body is refused, not truncated', async () => {
    const result = await callTool(tokens.all!, 'add_comment', {
      card_id: world.card,
      body: 'x'.repeat(4001),
    });
    expectError(result, 'VALIDATION');
  });

  // The cap counts characters, not UTF-16 units: 4,000 emoji fit.
  await run(group, 'add_comment accepts 4,000 emoji', async () => {
    const result = await callTool(tokens.all!, 'add_comment', {
      card_id: world.card,
      body: '🚀'.repeat(4000),
    });
    if (result.isError) throw new Error(`4,000 emoji refused: ${result.text.slice(0, 160)}`);
  });

  // Coverage acceptance (card #156 #1): every registry tool has happy +
  // scope cases; the table has no stale entries.
  await run(group, 'coverage: every registry tool has happy + invalid + scope cases', () => {
    const problems = assertTableCoversRegistry();
    if (problems.length > 0) throw new Error(problems.join('; '));
  });
}

// ── main ────────────────────────────────────────────────────────────────────

/** Exit code for "nothing to test against": a failure in CI. */
const unreachable = (): number => (Deno.env.get('CI') ? 1 : 0);

async function main(): Promise<number> {
  if (!(await stackReachable())) {
    console.error(
      '[mcp-contract] local stack unreachable at 127.0.0.1:54322 — contract suite did not run',
    );
    return unreachable();
  }
  // The served function must answer before seeding: without it every
  // case would fail on connection refused, not on contracts.
  try {
    await rpc(tokens.all ?? 'orb_contract_probe', 'ping');
  } catch {
    console.error(
      '[mcp-contract] MCP function not reachable on 127.0.0.1:54321 — start it with `supabase functions serve mcp` (or run `pnpm test:mcp`, which serves it)',
    );
    return unreachable();
  }

  await seedWorld(ALL_TOOLS);
  try {
    await protocolCases();
    await snapshotCases();
    await toolCases();
  } finally {
    await teardownWorld();
  }

  // ── report ──
  const pass = results.filter((r) => r.outcome === 'pass').length;
  const expectedFails = results.filter((r) => r.outcome === 'expected-failure');
  const healed = results.filter((r) => r.outcome === 'expected-failure-passed');
  const failures = results.filter((r) => r.outcome === 'fail');
  console.log(
    `\nmcp contract suite: ${pass} passed, ${failures.length} failed, ${expectedFails.length} expected-failure (documented tool gaps)`,
  );
  for (const r of healed) console.log(`  [healed] ${r.name}: ${r.detail}`);
  for (const r of expectedFails) console.log(`  [gap] ${r.name}: ${r.detail}`);
  for (const r of failures) console.log(`  [FAIL] ${r.group} / ${r.name}: ${r.detail}`);
  return failures.length > 0 ? 1 : 0;
}

Deno.exit(await main());
