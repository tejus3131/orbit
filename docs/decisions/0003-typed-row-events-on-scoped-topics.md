# ADR-0003: Typed row events on scoped topics; resync is a fallback

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process); the delivery redesign is RFC card #133, accepted 2026-12-05 — its delivery decisions are ADR-0030 · **Implementation:** partial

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

- Done on the board topic: `boardStream` (`src/lib/boards/stream.ts`) binds
  `tags` with a workspace filter, ships `card_tags` / `card_assignees`
  join rows and `card_counters` rows into the pure fold
  (`src/lib/board-fold.ts`), with no re-query on the hot path.
- Not done: delivery is Supabase `postgres_changes` into a per-viewer
  server `live()` producer, which re-yields the whole folded snapshot to
  the browser — not typed events on a shared topic. `workspaceStream`
  (`src/lib/workspaces/streams.ts:20`) still re-fetches the whole workspace
  detail on any bound change, a tag rename included. (Every binding is
  scoped to the viewer since #126 — `pnpm check:realtime` enforces it —
  but the delivery shape is unchanged.) Board card: #133 (realtime
  RFC).
