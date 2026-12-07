# ADR-0003: Typed row events on scoped topics; resync is a fallback

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process); the delivery redesign is RFC card #133, accepted 2026-12-05 — its delivery decisions are ADR-0030 · **Implementation:** implemented (card #296, 2026-12-07)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-07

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

State on 2026-12-07: **implemented.** Every viewer reads the board and workspace through scoped v2 topics (ADR-0030); a one-row change arrives as a typed row event or an id-only notice, and `resync` fires only for access changes and the drift bound.

- Board topic: `board:<id>:<v>` carries typed rows for lists, cards, the
  join tables, counters, chat, comments, events and revisions
  (`src/lib/rt/connection.ts`, `src/lib/rt/envelope.ts`), decoded into the
  pure fold (`src/lib/board-fold.ts`) with no re-query on the hot path;
  `tags` ride the workspace topic.
- Workspace topic: `workspace:<id>:<v>` carries the roster, teams, tags and
  the workspace row; a tag rename is one broadcast that folds into the
  entity store and the detail forks with no refetch (J6,
  `e2e/j6-tag-rename.spec.ts`).
- The v1 delivery (Supabase `postgres_changes` into per-viewer server
  `live()` producers that re-yielded whole snapshots) was removed by #296;
  `pnpm check:realtime` forbids both from returning.
