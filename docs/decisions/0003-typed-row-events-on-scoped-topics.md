# ADR-0003: Typed row events on scoped topics; resync is a fallback

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process); the delivery redesign is RFC card #133 · **Implementation:** partial

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

`boardStream` subscribed to `tags` unfiltered; any rename pushed
`{kind:'resync'}` → 6-query re-snapshot × viewers × boards. Join-row
changes (`card_tags`, `card_assignees`) triggered `card-touch` — a fresh
`CardView` fetch per touched card per viewer.

## Decision

Topics are scoped (board topic, workspace topic); events are typed rows:
`{entity:'tag', id, op:'update', patch}` and join rows ship in the event,
applied in O(1). `resync` remains only for visibility-shaping changes and
the periodic drift bound.

## Consequences

Rename = one tiny broadcast. The fold grows event kinds (it was built pure
for exactly this). `card-touch` survives only for genuine whole-row
re-derivation (comment stats move to ADR-0007 counters).

## Verification

Done when every viewer holds one board topic and one workspace topic, a
one-row change reaches the client as a typed row event, and `resync` fires
only for access changes and the drift bound.

State on 2026-12-01: **partial.**

- Done on the board topic: `boardStream` (`src/lib/boards.ts:367`) binds
  `tags` with a workspace filter, ships `card_tags` / `card_assignees`
  join rows and `card_counters` rows into the pure fold
  (`src/lib/board-fold.ts`), with no re-query on the hot path.
- Not done: delivery is Supabase `postgres_changes` into a per-viewer
  server `live()` producer, which re-yields the whole folded snapshot to
  the browser — not typed events on a shared topic. `workspaceStream`
  (`src/lib/workspaces.ts:364`) still re-fetches the whole workspace
  detail on any bound change, a tag rename included. Several bindings are
  unfiltered (`boardsStream` at `src/lib/boards.ts:164`; `team_members`
  at `src/lib/boards.ts:447`; `workspaces` UPDATE at
  `src/lib/workspaces.ts:549`). Board cards: #126 (filters), #133
  (realtime RFC).
