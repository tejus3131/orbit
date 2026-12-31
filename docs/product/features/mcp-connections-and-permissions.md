# Feature: MCP connections and permissions

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-04 · **Describes:** current · **Cards:** #106, #76, #75→#111, #228, #112
**Purpose:** How an AI agent connects to Orbit through MCP, what a person grants it (per workspace, per action), how the grant is enforced, and how agent actions are labelled.

## What it does (user's words)

"I add Orbit's MCP URL to my agent (Claude, Cursor, VS Code…). A browser
page shows me which app is asking and lets me choose exactly what it
may do in each workspace, plus account-level things like my
notifications. My agent then works as me, never beyond what I allowed
and never beyond what I could do myself, and everything it does is
labelled as agent-made. I can rename, narrow, or revoke a connection at
any time."

## Rules & limits

- **Endpoint:** `https://<app>/api/mcp`, a pass-through proxy
  (`src/routes/api/mcp/[...path].ts`, `index.ts`) to the Supabase edge
  function (`supabase/functions/mcp/index.ts`). It's streamable HTTP
  and stateless: POST JSON-RPC only, with no sessions and no SSE stream.
- **OAuth 2.1-style flow:**
  - discovery at `/.well-known/oauth-authorization-server` and
    `oauth-protected-resource` (RFC 8414 / 9728)
  - dynamic client registration `POST …/register` (RFC 7591, stateless,
    rate-limited)
  - consent at `/mcp/authorize`
  - `POST …/token` exchange
  - PKCE **S256 required**
  - codes are single-use with a **10-minute** TTL (`mcp_auth_codes`,
    `0045`)
  - the issuer is sent on the callback (RFC 9207)
- **Redirect URIs:** https anywhere; http only on loopback; native-app
  schemes (e.g. `cursor://…`). `javascript:`, `data:`, `file:` and
  similar are refused, as are fragments and embedded credentials
  (`src/lib/mcp-redirect.ts`, mirrored in the edge function).
- **The token** is an `orb_…` bearer stored only as a SHA-256 hash
  (`api_tokens.token_hash`), with `last_used_at` stamped on use. There's
  no expiry. It's revoked by deleting the row.
- **Acts as the person:** `mcp_exec` sets `role = authenticated` and
  `request.jwt.claims.sub` to the token's user, so **RLS applies exactly
  as on the web**.
- **The permission model** (`src/lib/mcp-permissions.ts`):
  - **Per-workspace entities:** boards, cards, lists, chat & comments,
    search, tags, teams, people & invites, board access & mentions,
    workspace settings (owners). Each
    has actions (read, create, edit, delete…).
  - **Account bucket** (`"*"` in `workspace_ops`): profile & status,
    notifications, workspaces (list, create).
  - **Baseline**, always on: `get_me`, `list_workspaces`. This means even
    an account-only or empty-scope connection can call `list_workspaces`,
    and it lists **every workspace the person belongs to** — name, id,
    role, board-creation policy — not just workspaces in the connection's
    scope. Board-level tools on a workspace outside the scope still fail
    with `OUT_OF_SCOPE`; the listing itself is not scope-filtered.
  - Writes imply reads, and dependencies resolve both ways
    (`implies` / `requires`).
  - **Role-capped:** the picker only offers what the person's workspace
    role allows (`actionOffered`). The server re-caps
    (`capSelection` in `approveMcpClient`, `src/lib/mcp-auth.ts`). Caps
    are recomputed when roles change (`recapTokensForUsers`,
    `src/lib/tokens.ts`).
  - **Workspace-gated:** "Create boards" is offered only where the
    board-creation policy allows the person.
- **On connecting**, `initialize` names the workspaces the connection
  works in, or says it has none, and links to its page for what to tick
  (`supabase/functions/mcp/intro.ts`).
- **Changing permissions:** works on the agent's next call, both ways, with no
  reconnect (#354). A client reads `tools/list` once, when it connects, so
  the list is the same for every connection.
- **Names and effects:** a tool is called what the app calls the action
  (`retire_board`, `deactivate_team`). Each declares its `effect`: reads,
  changes or removes, sent as MCP annotations so an AI app can ask first. The
  ops behind them keep their first names (`delete_board`), because stored
  permissions name ops. A former tool name still works, and is not listed.
- **Panels** (MCP Apps, `supabase/functions/mcp/panels.ts`): an AI app draws
  a panel on every call of a tool that names one, so only `show_panel` does.
  Reading tools stay text. It is its own permission (Across your account →
  Panels), off until its person ticks it; only an old connection with no
  permission list has it already. The page loads nothing
  from outside and calls the same tools as the agent, on the same connection:
  it can do nothing the agent may not, and what is done in it counts as the
  agent's, so it cannot answer a question.
- **Clicks that count as the person's** (Panels → Count my clicks there as
  mine; op `panel_clicks`; migration 0164): Orbit sees one connection for agent
  and panel and cannot tell who clicked, so this takes the AI app's word. It is
  ticked with "Everything" and with the Panels checkbox, and says what it means
  where it is ticked. An old connection with no permission list does not have it. The panel calls
  `panel_click`, which apps hide from their agent, with a code from the last
  result's `_meta`, which apps keep from it too. A code works once, for one
  connection, for an hour. Such a click runs as the person (`agent` false, with
  the connection's name), may answer a question, and shows as "You, in
  <connection>". It still needs the permission of what it does.
  Until Orbit has said whether clicks count, the panel shows "Checking…" where
  the buttons go, and offers neither way to answer. Orbit always sends the code
  or a link to the connection's settings. An app that passes on neither has left
  out `_meta`: the panel then says the app can't do this yet, and does not blame
  a setting.
- **Serious changes are confirmed in Orbit.** The people panel lists a
  workspace's members to anyone who may read them. A role or a removal chosen
  there opens `/w/:ws/people?person=…&change=…`: Orbit's own page, with the
  question on it. Nothing happens until the person clicks there, signed in, and
  the page follows their role. The link carries no permission.
- **One request for a panel** (`panel_load`, `supabase/functions/mcp/panel-load.ts`):
  an app sends a panel's requests one by one and may wait a second or two around
  each. So one request reads up to six views, each held to the permission of its
  own reads. Apps hide it from their agent; it shows nothing the reading tools
  don't. The panel draws what it has, then checks it, and reads ahead what its
  person is likely to open: three boards at a time, or the cards in view.
- **Enforcement:** on every call, never by hiding a tool. `tools/call`
  checks the grant (`opAllowed`) and a refusal names the connection's page. Inside SQL every op checks
  `mcp_scope_ok` (workspace boundary) and `mcp_op_ok` (per-workspace op
  grant).
- **A created workspace joins the creating connection** (ADR-21,
  `0100`): when a per-workspace connection with the account
  "Create workspaces" grant runs `create_workspace`, the new workspace
  is added to THAT connection's `workspace_ops` with all workspace
  permissions (the user is its owner — the grant is exactly what they
  could grant themselves on the connection page). The result names the
  connection, links to `/home/agents/<id>` where the user can restrict
  it, and says the connection now has full access to the new
  workspace. Only the creating connection gains it; the scope change
  is recorded in `api_token_events`. Nothing else softens: connections
  without the grant are still refused, and legacy workspace-scoped
  connections are still refused outright.
- **Legacy tokens** (`allowed_ops` / `workspace_scope`, no
  `workspace_ops`): `allowed_ops = null` means **every tool**. They
  convert on their next edit.
- **Provenance:** every row an agent writes to `events`,
  `messages` gets
  `agent = true` (trigger on `orbit.agent`, `0049`, renamed in `0085`).
  The UI shows an agent badge in chat, comments, and the timeline.
- **Rate limits** (per edge isolate, best effort): MCP calls 100 burst /
  20 per second per IP; register and token 10 burst / 0.5 per second.

## Data

`api_tokens` (`name`, `token_hash`, `workspace_ops`, legacy
`allowed_ops` / `workspace_scope`, `last_used_at`), `mcp_auth_codes`,
`api_token_events` (the append-only audit of connection scope changes:
`kind = 'workspace_scope_added'`, one row per grown token with the
workspace snapshot in `detail`).

## Web surface

- `/mcp/authorize`: the consent page, with a connection name and the
  org → entity → action picker (`PermissionPicker.tsx`). A signed-out
  visitor gets a sign-in link that returns with the OAuth request intact
  (`signInHref`, #104 / #111). Pressing **Allow** or **Deny** replaces the form
  for good (`createConsent.ts`, `ConsentOutcome.tsx`, ADR-0045): a desktop app
  opens over the browser, so the tab that is left says it can be closed. A
  refresh does not ask again, and the code is never stored.
- `/home/agents/[tokenId]`: rename, change permissions (same picker),
  revoke. Every successful mutation revalidates the router queries that
  cache it — `my-tokens` on rename and revoke, `connection` on all
  three — so the profile list and the detail page reflect the change on
  their next read, with no reload (#228). Revoke shows its in-flight
  state ("Revoking…") and is disabled while offline, with the reason
  on the page (it can't be queued).
- `/home/agents`: the list of connections.
- `/docs/mcp`: public setup docs and the tool list
  (`src/routes/docs/mcp.tsx`).

## MCP surface

There are 75 tools in `TOOLS` (`supabase/functions/mcp/tools.ts`,
assembled from the per-domain slices in `supabase/functions/mcp/tools/`). The
per-feature specs list them. Every mutating tool returns the result of
the change, never a silent null. Errors come back as
`isError: true` text, not protocol errors.

**Links people can open.** Every answer that names a card, a comment, a chat
message, a list or a board carries `open_url`, the app's short link (`/s/…`) to
that exact item, on this deployment's own address. It is added in one place
(`supabase/functions/mcp/links.ts`), so a new tool has it from the start. A list
opens its board; a notification opens its card or board, because it does not
record which comment it is about. The link gives no access: opening it goes
through sign-in and the usual checks.

## Network & failure behaviour

Each call is independent (stateless). A bad or unknown token gets 401
with `WWW-Authenticate: … resource_metadata=…`, and `invalid_token`
tells clients to re-run OAuth. A denied op returns a readable "not
allowed" message that names the connection's page. Telemetry capture is
fire-and-forget with a 1 s bound.

> **Offline target ([ADR-0022](../../decisions/0022-offline-model.md)):**
> MCP is online-only: agents are online clients, and every tool call
> needs the network. Creating or revoking a connection will be disabled
> with the reason shown, and the consent flow (which includes sign-in)
> is online-only.

## Telemetry

`mcp_tool_call` (`tool`, `op`, `workspace_id` when single, `ms`, `ok`,
`rows`, `app_environment`). It never includes tool arguments, and is
skipped when `POSTHOG_*` isn't set.

## Known gaps

- **#76: resolved by #112 (ADR-21)** — a workspace created through a
  scoped connection now joins that connection's scope with full
  workspace permissions; the result carries the connection-page link.
- **Cross-tab staleness:** `api_tokens` has no realtime channel, so a
  connection minted or revoked in one tab doesn't appear or disappear
  in another tab's open `/home/agents` until that tab revalidates. In-tab
  mutations revalidate (#228); a token minted by the OAuth exchange
  lands outside the browser entirely, so the list only catches it on
  the next read.
- **No `resolve_card` / `unresolve_card` tools**, even though they're in
  the permission taxonomy.
- **`mcp_exec` regressed to the inline body** in `0085_rebrand_orbit.sql`.
  The per-op functions (ADR-5) are no longer called.
- Tokens never expire. Rate limits are per isolate, not global. The edge
  function has no tests beyond `deno check` (audit A-31).
- Legacy `allowed_ops = null` tokens still see every tool.
