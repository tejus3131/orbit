# Add a mutation or an MCP op

**Type:** Guide
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-01
**Describes:** current
**Purpose:** How a write reaches the database from the web app and from an MCP agent today: the per-op SQL function, its grants, the dispatcher, the tool entry, the permission taxonomy, the web server function, and the op registry and sync engine.

A mutation in Orbit has **two entry paths** that end in the same tables:

```
web:  view → runOp (op registry) → sync engine outbox → server fn ('use server')
          → Supabase (caller's JWT, RLS) → realtime → live() producer → echo retires op
mcp:  agent → edge function (supabase/functions/mcp/index.ts) → mcp_exec (service role)
          → becomes the PAT user (RLS) → op body → same tables → same realtime → web echoes
```

**Today vs target (ADR-5):** the target is a single write path, where
the web server fn and `mcp_exec` both call one `mcp_<op>()` function per
op. Today:

- **The web never calls `mcp_<op>()`.** There are zero `.rpc('mcp_…')`
  calls in `src/`. Web server fns write tables directly
  (`src/lib/boards/`, `src/lib/workspaces/`). This is audit A-34.
- **`mcp_exec` doesn't call them either since 0085.**
  `0083_mcp_read_ops_thin_dispatcher.sql` made `mcp_exec` a thin
  dispatcher (one `return public.mcp_<op>(…)` line per op).
  `0085_rebrand_orbit.sql` then redefined `mcp_exec` with the older
  **inline** body: every op branch inline, no dispatch lines. Postgres
  keeps the last definition, so the live MCP path runs the inline
  branches. The `mcp_<op>()` functions from 0080–0083 still exist and
  still carry the grants from 0084, but nothing calls them.
- The per-op functions also originally set the pre-rebrand GUCs
  (`flowdeck.agent`, `flowdeck.purge`, in 0080–0082). 0085 and 0088
  renamed them to `orbit.agent` / `orbit.purge`; the
  triggers and guards read `orbit.agent` / `orbit.purge`. Restoring the
  dispatcher without the rename would break agent provenance and the
  purge paths (`mcp_merge_tags` and `mcp_delete_board_message` set
  `orbit.purge` in their current bodies).

So the first MCP op added after this guide should ship **after** a
migration that restores the thin dispatcher and re-creates the per-op
functions with `orbit.*` GUCs (card needed). The steps below assume
that's been done. Where it hasn't, step 3 says what to do instead.

---

## Part A: the SQL op

### 1. The per-op function

New migration `supabase/migrations/NNNN_mcp_<op>.sql`. The contract (from
`0080_mcp_card_comment_chat_ops.sql`, e.g. `mcp_create_card`):

```sql
create or replace function public.mcp_archive_widget(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null,
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql            -- SECURITY INVOKER (default): RLS decides
set search_path to 'public'
as $$
declare
  v_id uuid; v_board_id uuid; v_ws uuid;
begin
  -- 1. the acting user must be the JWT subject (web: own JWT; MCP: mcp_exec impersonation)
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;

  -- 2. resolve the target; a missing row says so (not a permission error)
  v_id := (p_arg->>'widget_id')::uuid;
  select w.board_id into v_board_id from public.widgets w where w.id = v_id;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'widget not found or no access', jsonb_build_object('entity', 'widget'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;

  -- 3. the connection's boundary: workspace scope + per-workspace op grant
  if not public.mcp_scope_ok(p_scope, v_ws)
     or not public.mcp_op_ok(p_ws_ops, 'archive_widget', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;

  -- 4. the write; RLS-dropped writes become a readable error
  update public.widgets set archived_at = now() where id = v_id;
  if not found then
    perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Widget'), jsonb_build_object('entity', 'widget'));
  end if;

  -- 5. the event log (timeline)
  perform public.log_event(p_user_id, 'archived', 'widget', v_id, v_board_id, null,
          jsonb_build_object('name', (select name from public.widgets where id = v_id)));

  -- 6. always return the result of the change, never a silent null
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('widget_id', v_id, 'archived', true));
end;
$$;
```

Rules:

- **Order of checks:** caller, then existence, then scope/op, then the
  write. "Not found" has to win over "no permission"
  (`0054_missing_entity_clarity.sql`).
- **Account-level ops** (no workspace): call
  `mcp_op_ok(p_ws_ops, '<op>', null)`. That only passes through the `'*'`
  bucket (`0051_workspace_permissions.sql`).
- **Scope is fail-closed** (`0089`): `p_scope` NULL = unrestricted
  (legacy tokens, direct web calls), `{}` = no workspace, a list = those
  workspaces. Filter with `mcp_scope_ok(p_scope, <ws>)`. Never write a
  `cardinality(p_scope) = 0 or …` shortcut (pgTAP rejects it). Declare
  `p_scope uuid[] default null`, not `'{}'`.
- **Pagination** for list ops: clamp `limit` to 1..200 (default 50) and
  page with the `mcp_cursor_*` helpers, returning `{items, next_cursor}`
  (see `mcp_list_boards`, 0083).
- **No unqualified `DELETE`.** Supabase rejects `delete from t` without a
  `WHERE` ("DELETE requires a WHERE clause": PostgREST sessions load
  pg-safeupdate; psql and pgTAP don't). That was the #111 bug, fixed in
  `0090`. Use `delete … where true` for scratch tables;
  `supabase/tests/05_access_flow.test.sql` rejects a WHERE-less DELETE in
  any public function.
- **Validate inputs** and raise through the error catalogue
  (`orb_raise`, docs/standards/errors.md): the code is the stable handle
  agents and the UI switch on, the human message travels in the raise's
  DETAIL, and the edge function shows the agent both
  (`Error: ORB_<CODE> — <message>`, `isError: true`).

### 2. Grants

`CREATE FUNCTION` grants `EXECUTE` to `PUBLIC` by default.
`0084_mcp_op_grants.sql` fixed the functions that existed then with a
**one-time** loop. It set no default privileges, so **every new
`mcp_<op>` needs its grants in its own migration**:

```sql
revoke execute on function public.mcp_archive_widget(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_archive_widget(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
```

`authenticated` is the web path (ADR-5) and `service_role` is direct
administrative use. `mcp_exec` itself stays service-role-only, because
it **trusts** `p_user_id`.

### 3. The dispatch line in `mcp_exec`

**With the thin dispatcher restored:** add one line to `mcp_exec`, in the
same migration, by `create or replace` of the **latest** `mcp_exec` body.
Copy it from the newest migration that defines it
(`grep -l "function public.mcp_exec" supabase/migrations/*.sql | tail -1`),
never from memory. That's how 0085 regressed.

```sql
    when 'archive_widget' then
      return public.mcp_archive_widget(p_user_id, p_arg, v_scope, p_ws_ops);
```

**Today (0085 inline body):** there are no dispatch lines to copy.
Adding an op means re-creating the whole inline `mcp_exec` from
`0085_rebrand_orbit.sql` with your dispatch line added. Do the
restoration migration first instead (see the top of this guide).

`mcp_exec` sets `orbit.agent = 'true'`, impersonates the user
(`role = authenticated`, `request.jwt.claims.sub = p_user_id`), and
computes `v_scope`. Your op inherits all of that.

## Part B: the MCP surface

### 4. The tool entry

Add a `ToolDef` to the fitting domain module in
`supabase/functions/mcp/tools/` (each is a contiguous run of the registry;
`supabase/functions/mcp/tools.ts` assembles `TOOLS` from them in
tools/list order):

```ts
{
  name: 'archive_widget',
  description: 'Archive a widget. Boards where you only have view access fail with a read-only error.',
  inputSchema: {
    type: 'object',
    properties: { widget_id: { type: 'string', format: 'uuid' } },
    required: ['widget_id'],
    additionalProperties: false,
  },
  op: 'archive_widget',     // the mcp_exec op name
},
```

- The description is the one context every agent is guaranteed to see.
  State the view-access behaviour and any refusal, and use
  `MENTION_SYNTAX` if the op takes rich text. If the op **returns
  user-authored text**, the marking is automatic (the result choke
  point, [ADR-29](../decisions/0029-untrusted-content-marking.md)) —
  but a user-text field under a name not yet in the registries in
  `supabase/functions/mcp/untrusted.ts` must be added there in the same
  PR, plus a case in the contract suite's untrusted-content group
  (`supabase/tests/mcp_contract/mod.ts`). When unsure, mark.
- `tools/list` only delivers tools the token may run (`opAllowed`), and
  `tools/call` re-checks before calling `mcp_exec`.
- An op with **no** TOOLS entry can't be reached by agents. Today
  `resolve_card` / `unresolve_card` exist in `mcp_exec` and in the
  permission taxonomy, but have no tool. `delete_card`'s description
  tells agents to "use resolve_card instead", and they can't.
- `pr-intel` posts a comment listing added and removed tools
  ([ci-cd.md](../runbooks/ci-cd.md) W1b). `pnpm check:functions` runs the same
  `deno check` CI runs. It's also part of `pnpm preflight:full`.

### 5. The permission taxonomy

Add the op to an entity/action in `src/lib/mcp-permissions.ts`:

- `WORKSPACE_ENTITIES` for anything workspace-scoped, `ACCOUNT_ENTITIES`
  for account-level ops (they land in the `'*'` bucket of
  `workspace_ops`).
- Put it in an existing action (`ops: [...]`) or add a `write(...)`
  action with `requires: '<entity>.read'`, `implies`, and `role` (the
  workspace role the web app needs). The consent page and connection
  page clamp offers by role (`actionOffered`, `capWorkspaceOps`).
- If it's missing here, **per-workspace tokens can never get the op**
  (they only hold ops the picker can express). Legacy tokens with
  `allowed_ops = null` see every tool.
- Existing grants don't gain the op automatically. Users re-consent or
  edit the connection.
- Update `src/lib/mcp-permissions.test.ts`.

### 6. Docs for agents

- `src/routes/docs/mcp.tsx` has its own `TOOLS` table. Add the tool
  there (the PR template requires it for MCP changes).
- `.agents/skills/orbit/SKILL.md` if the op changes how agents should
  work.

## Part C: the web path

### 7. The server function

Today the web writes tables directly in a server fn. Follow the shape of
`moveCard` in `src/lib/boards/cards.ts`:

```ts
export async function archiveWidget(widgetId: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient(); // caller's JWT, RLS applies
  const id = assertId(widgetId, 'widget id');
  const user = await requireUser(supabase); // throws AuthRequiredError (src/lib/auth-required.ts)
  const { error } = await supabase
    .from('widgets')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(error.message);
  // timeline: supabase.rpc('log_event', …) as logCardEvent does
}
```

- Use `friendlyError('…')` (`src/server/friendly.ts`) for any message a
  user is meant to read. Production sanitises every other server-fn error
  to "Internal Server Error" (only errors marked with `markSafeError`
  pass), so a plain `new Error(error.message)` shows users the generic
  text, and only shows the raw message in dev. For an RPC whose function
  raises catalogue codes (0097, docs/standards/errors.md), rethrow
  through `orbitFromPostgrest(error) ?? new Error('…')` instead: the
  catalogue failure carries its own safe human text, and anything else
  stays generic. Never pass a raw `.message` through `friendlyError`
  (`scripts/check-errors.mjs` blocks it).
- **Target (ADR-5):** call the per-op function instead, under the user's
  JWT: `supabase.rpc('mcp_archive_widget', { p_user_id: user.id, p_arg: { widget_id: id } })`.
  Leave `p_scope` / `p_ws_ops` at their defaults (unrestricted). The
  grant from step 2 is what makes this legal. No web code does this yet.
  The first fn that does must regenerate the types the RPC name comes
  from: `src/types/database.generated.ts` is generated (`pnpm db:types`,
  card #155 — never hand-edit it; CI fails the PR on drift).

### 8. The op registry

Never inline a mutation outside the engine (AGENTS.md → Gotchas;
performance-rules 8). Board-scoped ops go in `src/lib/board-ops.ts`, and
workspace-scoped ops (members, invites, access, teams, policy, dashboard
board list) go in `src/lib/workspace-ops.ts`. For a board op:

1. Add a payload type with `kind: 'archive-widget'` to the
   `BoardOpPayload` union.
2. Add the kind to `OPS_KNOWN`. Receivers ignore unknown kinds, which
   is how older and newer clients stay compatible.
3. `guardsFor`: the entity ids the op protects (`card:` ids today are
   bare ids; `BOARD_ENTITY` for the board row).
4. `tempIdsFor`: ids created locally that the echo replaces (creates use
   `tempId` plus a `clientOp` stamp persisted on the row, so
   `echoBoardOp` can match exactly).
5. `applyBoardOp`: the local apply. The author and every receiver run
   **the same code**, and it ends with `sortBoardDraft`.
6. `echoBoardOp`: true when the durable snapshot contains the effect.
   This is the **only** retirement. A predicate that can never become
   true leaves the op "Syncing" until the 10 s ACK timeout and the
   15 s remote TTL (`src/lib/sync/engine.ts`).
7. **Kept ops stay kept** (L3 rule 5). Never delete a kind, because
   in-flight relays from old clients still use it (`DeleteCardOp` is
   kept on purpose).

### 9. Run it through the engine

From the route, call `runOp(payload, () => serverFn(...), telemetry?)`
(`src/components/board/route/create-board-sync.ts`). It:

- `engine.mutate(...)`: instant local apply, guards, then `send` (the
  server fn, whose resolution is the ACK), then retirement when the live
  stream's snapshot passes `echo`
- `presence.broadcastOp({opId, payload})`: relays the op to other
  viewers, who `applyRemote` it as a provisional prediction. If the send
  fails, `broadcastOpFail(opId)` makes them drop it.

The optional `telemetry` closure fires once, when the echo retires the
**author's** op (`OpSpec.telemetry`).

**Offline today:** the outbox is in memory only (audit A-41). An op
queued while offline is lost on reload. A persistent outbox is card #144.

### 10. Make sure the echo arrives

The echo only comes if the board stream sees the change. The table must
be bound in `boardStream` (`src/lib/boards/stream.ts`) and published to
realtime, and its board revision must bump. See
[add-a-realtime-event.md](./add-a-realtime-event.md) and
[add-an-entity.md](./add-an-entity.md) §3–4. An MCP write produces the
same echo, so the web shows agent changes live with no extra work.

## Checklist

- [ ] Thin dispatcher restored in a prior migration (until then, see step 3)
- [ ] `mcp_<op>()`: caller → existence → scope/op → write → `log_event` → `{ok, data}`
- [ ] No fail-open empty-scope shortcut; no unqualified `DELETE`
- [ ] `revoke … from public, anon` + `grant … to authenticated, service_role` in the same migration
- [ ] Dispatch line added to the **latest** `mcp_exec` body
- [ ] `TOOLS` entry (`name`, description with view-access behaviour, strict `inputSchema`, `op`)
- [ ] New user-text result fields added to `supabase/functions/mcp/untrusted.ts` (+ contract case)
- [ ] Op added to an action in `src/lib/mcp-permissions.ts` (+ test)
- [ ] `src/routes/docs/mcp.tsx` tool table updated; skill updated if behaviour changed
- [ ] Web server fn (`'use server'`, request client, `assertId`, `requireUser`, `friendlyError`)
- [ ] Op kind in `board-ops.ts` / `workspace-ops.ts`: type, `OPS_KNOWN`, guards, temp ids, apply, echo
- [ ] Called through `runOp` / `engine.mutate`, never inline
- [ ] Echo path verified: table published, bound in the producer, revision bumps
- [ ] `pnpm preflight` green (and `pnpm preflight:full` with a local stack for server/MCP changes)
