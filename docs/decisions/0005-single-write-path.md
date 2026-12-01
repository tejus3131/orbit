# ADR-0005: Single write path — decompose `mcp_exec`

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** partial

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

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

State on 2026-12-01: **partial.**

- The per-op functions exist (`supabase/migrations/0080_mcp_card_comment_chat_ops.sql`
  through `0083_mcp_read_ops_thin_dispatcher.sql`, grants in
  `0084_mcp_op_grants.sql`), and 0083 made `mcp_exec` a thin dispatcher.
- **But the live `mcp_exec` is a monolith again.**
  `supabase/migrations/0085_rebrand_orbit.sql:181` redefines `mcp_exec`
  with every op inlined (lines 181–2158, 54 `when` branches, no calls to
  the `mcp_<op>` functions). The last definition wins, so MCP traffic no
  longer runs through the per-op functions.
- The web side never started: no server fn in `src/` calls an `mcp_*`
  function. Mutations write tables directly, for example `updateCard`
  (`src/lib/boards.ts:1306`) deletes and re-inserts `card_assignees` and
  `card_tags` in separate calls.

Board cards: #129–#132.
