# ADR-0004: One events table (Jira changegroup pattern)

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

Three overlapping systems: `activity` (legacy since 0032 moved the revision
to `board_revisions`), `card_events` (card audit trail), and read-time
`position()` string scans over message bodies for the tag capsule —
unindexable, re-scanned per page.

## Decision

One `events` table: actor, entity type/id, kind, `detail` jsonb carrying
`{id, name}` snapshots (the 0058 pattern, generalized), scoped refs
(workspace/board/card). `card_events` folds in via additive migration;
`activity` retires; backlinks and the tag capsule read from the log;
timelines subscribe live (the table is realtime-published).

## Consequences

One event vocabulary; the 10s timeline poll dies; the capsule becomes an
indexed cursor read. Jira's lesson kept: store the id _and_ the display
snapshot at write time so history renders even when the entity is gone.

## Verification

State on 2026-12-01: **done.** The table and writer cutover are
`supabase/migrations/0075_events_table.sql` and
`0076_events_writer_cutover.sql`; the tag capsule reads the log
(`0077_tag_capsule_from_log.sql`); `card_events` and `activity` are retired
(`0078_retire_card_events_activity.sql`). The board topic binds `events`
INSERTs (`src/lib/boards/stream.ts`, the `events` binding in `boardStream`), and
the card timeline no longer polls (`src/components/board/card-drawer/timeline.ts`).
