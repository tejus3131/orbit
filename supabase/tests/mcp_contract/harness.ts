// Harness for the MCP contract suite (card #156): the psql side of the
// local stack (world seeding, token minting), the HTTP side of the served
// edge function (JSON-RPC calls), and shared assertion helpers.
//
// Environment contract (mirrors the server job in CI and dev-setup.md):
//   - local stack running (`supabase start && supabase db reset`)
//   - the MCP function served (`supabase functions serve mcp`, or the
//     bundled orchestrator `pnpm test:mcp`, which serves it for you)
//   - psql on PATH, no .env needed — the stack URL is the CLI default.
//
// TESTS ONLY: nothing here mutates migrations, and every token plaintext
// is minted at run time and never written anywhere but memory.

export const DB_URL =
  Deno.env.get('MCP_CONTRACT_DB_URL') ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const MCP_ORIGIN = Deno.env.get('SUPABASE_URL') ?? 'http://127.0.0.1:54321';
export const MCP_URL = `${MCP_ORIGIN.replace(/\/+$/, '')}/functions/v1/mcp`;

/** Run SQL statements in ONE psql session; returns the LAST result value. */
export async function psql(...statements: string[]): Promise<string> {
  const args = [DB_URL, '-v', 'ON_ERROR_STOP=1', '-qAt'];
  for (const s of statements) args.push('-c', s);
  const cmd = new Deno.Command('psql', { args, stdout: 'piped', stderr: 'piped' });
  const { code, stdout, stderr } = await cmd.output();
  if (code !== 0) {
    throw new Error(`psql failed (${code}): ${new TextDecoder().decode(stderr)}`);
  }
  return new TextDecoder().decode(stdout).trim();
}

export async function stackReachable(): Promise<boolean> {
  try {
    await psql('select 1');
    return true;
  } catch {
    return false;
  }
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ── token minting ──────────────────────────────────────────────────────────

export type TokenShape = {
  /** Legacy flat op allowlist; null = account-wide (every tool). */
  allowed_ops?: string[] | null;
  /** Per-workspace consent shape: { "<ws>": [ops], "*": [ops] }. */
  workspace_ops?: Record<string, string[]> | null;
  /** Legacy workspace boundary; null = unrestricted. */
  workspace_scope?: string[] | null;
};

/** Mint a PAT for the fixture owner. The plaintext never touches disk. */
export async function mintToken(shape: TokenShape): Promise<string> {
  const token = `orb_contract_${crypto.randomUUID().replace(/-/g, '')}`;
  const hash = await sha256Hex(token);
  const textArray = (value: string[] | null | undefined) =>
    value === null || value === undefined
      ? 'null'
      : value.length === 0
        ? "'{}'"
        : `array[${value.map((v) => `'${v}'`).join(',')}]`;
  await psql(
    `insert into public.api_tokens (user_id, name, token_hash, workspace_scope, allowed_ops, workspace_ops)
     values ('${world.owner}', 'mcp-contract-probe', '${hash}',
             ${textArray(shape.workspace_scope ?? null)},
             ${textArray(shape.allowed_ops ?? null)},
             ${shape.workspace_ops === null || shape.workspace_ops === undefined ? 'null' : `'${JSON.stringify(shape.workspace_ops)}'::jsonb`})`,
  );
  return token;
}

// ── MCP client ─────────────────────────────────────────────────────────────

/**
 * The edge function rate-limits per IP (a 100-token bucket refilling at
 * 20/s): the suite makes ~170 calls from one address, so every request
 * is paced to ~18/s — the bucket never drains and no case sees
 * ORB_RATE_LIMITED.
 */
const MIN_CALL_INTERVAL_MS = 55;
let lastCallAt = 0;

function pace(): Promise<void> {
  const wait = Math.max(0, lastCallAt + MIN_CALL_INTERVAL_MS - Date.now());
  lastCallAt = Date.now() + wait;
  return new Promise((resolve) => setTimeout(resolve, wait));
}

export type RpcResult = {
  /** HTTP status of the raw response (protocol-level cases only). */
  status: number;
  body: Record<string, unknown>;
};

/** One JSON-RPC message against the served function. */
export async function rpc(
  token: string | null,
  method: string,
  params?: Record<string, unknown>,
  raw?: string,
): Promise<RpcResult> {
  await pace();
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: raw ?? JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

export type ToolResult = {
  isError: boolean;
  text: string;
  /** The parsed JSON payload of a successful call (the op's data object). */
  data: Record<string, unknown> | null;
};

/** tools/call with the MCP result shape unwrapped. */
export async function callTool(
  token: string,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const { body } = await rpc(token, 'tools/call', { name, arguments: args });
  const result = body.result as
    { content?: { type: string; text: string }[]; isError?: boolean } | undefined;
  const err = body.error as { message?: string } | undefined;
  if (!result) {
    // A protocol-level failure (unknown tool, auth) is a suite error here:
    // per-tool cases always name a real tool with a valid token.
    throw new Error(
      `tools/call ${name} returned no result: ${err?.message ?? JSON.stringify(body)}`,
    );
  }
  const text = result.content?.[0]?.text ?? '';
  let data: Record<string, unknown> | null = null;
  if (!result.isError) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`tools/call ${name} returned non-JSON payload: ${text.slice(0, 200)}`);
    }
    // Card #109: EVERY successful result carries the untrusted-content
    // envelope — the choke point in http.ts applies it to all tools, so
    // a new tool cannot forget it; this pin keeps that true at test
    // level too (a result without the marker fails here, whichever
    // case called it).
    assert(
      Array.isArray(data?.untrusted_fields),
      `tools/call ${name} result has no untrusted_fields envelope: ${text.slice(0, 160)}`,
    );
  }
  return { isError: result.isError === true, text, data };
}

/** tools/list for a token: the per-connection tool surface. */
export async function toolsList(token: string): Promise<Record<string, unknown>[]> {
  const { body } = await rpc(token, 'tools/list');
  const result = body.result as { tools?: Record<string, unknown>[] } | undefined;
  if (!result?.tools) throw new Error(`tools/list failed: ${JSON.stringify(body)}`);
  return result.tools;
}

// ── the scratch world ───────────────────────────────────────────────────────

/** The fixture users are FIXED (idempotent re-seed, like mcp-ops.test.ts):
 * a crashed run leaves rows the next run re-uses and purges. */
export const OWNER = '1c0a2b3d-0000-4000-8000-00000000a156';
export const MEMBER = '2d1b3c4e-0000-4000-8000-00000000b156';

export const world: {
  owner: string;
  member: string;
  /** The member's person team in ws1 — what content points at. */
  memberPerson: string;
  /** The owner's, who every connection here works for. */
  ownerPerson: string;
  ws1: string;
  ws2: string;
  board: string;
  board2: string;
  boardDel: string;
  boardRev: string;
  list: string;
  listOther: string;
  listDel: string;
  list2b: string;
  card: string;
  cardOther: string;
  card2b: string;
  tagA: string;
  tagB: string;
  tag2b: string;
  tag2c: string;
  team: string;
  teamDel: string;
  invite: string;
  invite2b: string;
  team2b: string;
  comment: string;
  comment2b: string;
  message: string;
  message2b: string;
  notification: string;
} = {
  owner: OWNER,
  member: MEMBER,
  memberPerson: '',
  ownerPerson: '',
  ws1: '',
  ws2: '',
  board: '',
  board2: '',
  boardDel: '',
  boardRev: '',
  list: '',
  listOther: '',
  listDel: '',
  list2b: '',
  card: '',
  cardOther: '',
  card2b: '',
  tagA: '',
  tagB: '',
  tag2b: '',
  tag2c: '',
  team: '',
  teamDel: '',
  invite: '',
  invite2b: '',
  team2b: '',
  comment: '',
  comment2b: '',
  message: '',
  message2b: '',
  notification: '',
};

/** The minted connection tokens, keyed by role in the cases. */
export const tokens: Record<string, string> = {};

/** mcp_exec as postgres (superuser) — the seeding path, NOT under test. */
async function exec(op: string, arg: Record<string, unknown>): Promise<Record<string, unknown>> {
  const out = await psql(
    `select public.mcp_exec('${OWNER}', '${op}', '${JSON.stringify(arg)}'::jsonb)`,
  );
  const parsed = JSON.parse(out) as {
    ok?: boolean;
    data?: Record<string, unknown>;
    error?: string;
  };
  if (parsed.ok !== true || !parsed.data) {
    throw new Error(`seed mcp_exec ${op} failed: ${out}`);
  }
  return parsed.data;
}

function seedUser(id: string, email: string, display: string): string {
  return `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change, email_change_token_new)
   select '${id}',
          coalesce((select instance_id from auth.users limit 1), '00000000-0000-0000-0000-000000000000'),
          'authenticated', 'authenticated', '${email}', 'x', now(), now(), now(),
          '{"provider":"email","providers":["email"]}', '{"display_name":"${display}"}', '', '', '', ''
   on conflict do nothing;
   -- Upsert, not on-conflict-do-nothing: the auth.users insert trigger
   -- derives profiles.display_name from the email local-part, and the
   -- suite asserts the display names it seeds.
   insert into public.accounts (id, email, display_name) values ('${id}', '${email}', '${display}')
   on conflict (id) do update set display_name = excluded.display_name`;
}

/** Every tool's op name, in TOOLS registry order — the mirror list the
 * suite coverage check and the tools/list snapshot pin (cases.ts). */
async function seedInvite(workspaceId: string): Promise<string> {
  const email = `invite-${workspaceId}@orbit.local`;
  await exec('invite_member', { workspace_id: workspaceId, email });
  return await psql(`select id from public.workspace_invites where email = '${email}'`);
}

export async function seedWorld(allOps: string[]): Promise<void> {
  // Leftovers from a crashed run: purge first (the sanctioned path).
  await psql(
    'begin',
    "select set_config('orbit.purge', 'on', true)",
    `delete from public.workspaces w where exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id = '${OWNER}' and m.role = 'owner')`,
    'commit',
  );
  await psql(`delete from public.api_tokens where name = 'mcp-contract-probe'`);
  await psql(seedUser(OWNER, 'mcp-contract-owner@orbit.local', 'Contract Owner'));
  await psql(seedUser(MEMBER, 'mcp-contract-member@orbit.local', 'Contract Member'));

  const ws1 = await exec('create_workspace', { name: 'Contract WS one' });
  const ws2 = await exec('create_workspace', { name: 'Contract WS two' });
  world.ws1 = ws1.workspace_id as string;
  world.ws2 = ws2.workspace_id as string;
  await psql(`select public.join_workspace('${world.ws1}', '${MEMBER}', 'member')`);
  world.memberPerson = await psql(`select public.person_of('${world.ws1}', '${MEMBER}')`);
  world.ownerPerson = await psql(`select public.person_of('${world.ws1}', '${OWNER}')`);

  // The in-scope world (ws1)…
  world.board = (await exec('create_board', { name: 'Contract board', workspace_id: world.ws1 }))
    .board_id as string;
  world.boardDel = (await exec('create_board', { name: 'Doomed board', workspace_id: world.ws1 }))
    .board_id as string;
  // #268 — a board seeded RETIRED, through the same op the delete_board
  // case runs: the revive_board happy case needs one whatever order the
  // cases execute in (it retires a fresh board cleanly — no cards yet).
  world.boardRev = (await exec('create_board', { name: 'Retired board', workspace_id: world.ws1 }))
    .board_id as string;
  await exec('delete_board', { board_id: world.boardRev });
  world.list = (await exec('create_list', { board_id: world.board, name: 'Probe list' }))
    .list_id as string;
  world.listDel = (await exec('create_list', { board_id: world.board, name: 'Doomed list' }))
    .list_id as string;
  world.listOther = await psql(
    `select id from public.lists where board_id = '${world.board}' and name = 'In progress' limit 1`,
  );
  world.card = (
    await exec('create_card', { list_id: world.list, title: 'Probe card', priority: 'high' })
  ).card_id as string;
  world.cardOther = (await exec('create_card', { list_id: world.listOther, title: 'Other card' }))
    .card_id as string;
  world.tagA = (await exec('create_tag', { workspace_id: world.ws1, name: 'probe-a' }))
    .tag_id as string;
  world.tagB = (await exec('create_tag', { workspace_id: world.ws1, name: 'probe-b' }))
    .tag_id as string;
  world.team = (await exec('create_team', { workspace_id: world.ws1, name: 'Probe team' }))
    .team_id as string;
  world.teamDel = (await exec('create_team', { workspace_id: world.ws1, name: 'Doomed team' }))
    .team_id as string;
  world.invite = await seedInvite(world.ws1);
  world.invite2b = await seedInvite(world.ws2);
  world.comment = (await exec('add_comment', { card_id: world.card, body: 'probe comment' }))
    .comment_id as string;
  world.message = (
    await exec('post_board_message', { board_id: world.board, body: 'probe message' })
  ).message_id as string;

  // …and the out-of-scope world (ws2) for the DB-level scope cases.
  world.board2 = (await exec('create_board', { name: 'Far board', workspace_id: world.ws2 }))
    .board_id as string;
  world.list2b = (await exec('create_list', { board_id: world.board2, name: 'Far list' }))
    .list_id as string;
  world.card2b = (await exec('create_card', { list_id: world.list2b, title: 'Far card' }))
    .card_id as string;
  world.tag2b = (await exec('create_tag', { workspace_id: world.ws2, name: 'far-a' }))
    .tag_id as string;
  world.tag2c = (await exec('create_tag', { workspace_id: world.ws2, name: 'far-b' }))
    .tag_id as string;
  world.team2b = (await exec('create_team', { workspace_id: world.ws2, name: 'Far team' }))
    .team_id as string;
  world.comment2b = (await exec('add_comment', { card_id: world.card2b, body: 'far comment' }))
    .comment_id as string;
  world.message2b = (
    await exec('post_board_message', { board_id: world.board2, body: 'far message' })
  ).message_id as string;

  world.notification = crypto.randomUUID();
  await psql(
    `select public.notify(jsonb_build_array(jsonb_build_object(
       'id', '${world.notification}', 'user_id', '${OWNER}', 'kind', 'mention',
       'board_id', '${world.board}', 'actor_id', '${MEMBER}', 'body', 'contract probe')))`,
  );

  // The connections under test. readOnly carries EVERY op in its ws1
  // bucket (the edge lets each op through; the DB scope gate is what
  // fires on ws2 entities) and an empty account bucket.
  tokens.all = await mintToken({});
  tokens.readOnly = await mintToken({ workspace_ops: { [world.ws1]: allOps, '*': [] } });
  tokens.none = await mintToken({ workspace_ops: { '*': [] } });
  tokens.wsLimited = await mintToken({
    workspace_ops: { [world.ws1]: ['get_board', 'create_card'], '*': ['get_me'] },
  });
  tokens.accountOnly = await mintToken({ workspace_ops: { '*': ['get_me', 'update_me'] } });
  tokens.legacyEmpty = await mintToken({ allowed_ops: [] });
}

export async function teardownWorld(): Promise<void> {
  try {
    await psql(
      'begin',
      "select set_config('orbit.purge', 'on', true)",
      `delete from public.workspaces w where exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id = '${OWNER}' and m.role = 'owner')`,
      'commit',
    );
  } catch {
    // Teardown is best-effort; the next run purges leftovers anyway.
  }
  await psql(
    `delete from public.api_tokens where name = 'mcp-contract-probe'`,
    `delete from auth.users where id in ('${OWNER}', '${MEMBER}')`,
  ).catch(() => {});
}

// ── assertions ──────────────────────────────────────────────────────────────

export class AssertionError extends Error {}

export function assert(cond: unknown, message: string): void {
  if (!cond) throw new AssertionError(message);
}

export function assertError(result: ToolResult, code: string): void {
  assert(result.isError, `expected an error result, got: ${result.text.slice(0, 160)}`);
  assert(
    result.text.includes(`ORB_${code}`),
    `expected ORB_${code} in the error, got: ${result.text.slice(0, 160)}`,
  );
}

/** A random uuid — the canonical "addressed row does not exist" input. */
export function missingId(): string {
  return crypto.randomUUID();
}
