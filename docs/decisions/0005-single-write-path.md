# ADR-0005: Single write path — decompose `mcp_exec`

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** partial

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-04

## Context

`mcp_exec` is ~2,000 lines of PL/pgSQL, redefined wholesale in 32 of 73
migrations; every mutation exists twice (web server fn + MCP branch); every
feature PR rewrote the monolith.

## Decision

Each op becomes its own DB function (`mcp_create_card`, `mcp_move_card`,
…); `mcp_exec` becomes a ~50-line dispatcher. Web server fns call the same
per-op functions — web and MCP cannot drift.

## Consequences

A new op = one small migration touching one function. The MCP edge
function's tool list maps 1:1 onto ops. Notification fan-out and event
logging live inside the per-op functions (one place).

## Verification

Done when the live `mcp_exec` only dispatches, and every web mutation
server fn calls the per-op function its MCP tool calls.

State on 2026-12-04: **partial — the web cutover is nearly done.**

- The per-op functions exist (`supabase/migrations/0080_mcp_card_comment_chat_ops.sql`
  through `0083_mcp_read_ops_thin_dispatcher.sql`, grants in
  `0084_mcp_op_grants.sql`); `0088_mcp_thin_dispatcher_restore.sql` keeps
  `mcp_exec` a thin dispatcher that forwards to them.
- The web side is cut over: card, tag, board, list, access, comment,
  board-chat, team, status and profile writes call per-op functions
  (#129–#131), and #132's second half moved the workspace settings and
  member surface too (`mcp_update_workspace`,
  `mcp_delete_workspace`, `mcp_revoke_invite`, `mcp_update_member_role`,
  `mcp_leave_workspace`, `mcp_remove_member`, `mcp_set_board_access`,
  migration 0108) — validation, permission checks, writes and
  notifications in one transaction, under the caller's JWT.
- What remains in TS: `createWorkspace` (the two-step bootstrap) and
  `inviteMember` (the Resend email side-effect), plus the account-level
  writers with no MCP twin (tokens, theme, notification read-state,
  chat prefs, MCP auth codes). `scripts/check-write-path.mjs` (part of
  `pnpm lint`) enforces the line: a new direct table write in `src/lib`
  fails CI unless it lands in the script's allow-list with a reason.

Board cards: #129–#132.
