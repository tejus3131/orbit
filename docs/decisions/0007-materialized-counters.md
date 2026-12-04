# ADR-0007: Materialized counters

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

Every snapshot ran `board_card_comment_stats` — an aggregate RPC — as one
of its six queries.

## Decision

Comment counts (and similar aggregates) become small counter rows
maintained by triggers in the same transaction as the change.

## Consequences

Snapshot loses a query permanently; counters are consistent
(transactional) and ride row events like any entity.

## Verification

State on 2026-12-01: **done.** `supabase/migrations/0074_card_counters.sql`
creates `card_counters`, maintained by triggers and backfilled from
`card_comments`. The board topic binds `card_counters` and folds each row
as a `card-counter` event (`src/lib/boards/stream.ts`, the `card_counters` binding
in `boardStream`).
