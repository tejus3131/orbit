# ADR-0034: One production release after P0 to P9

**Status:** Accepted · **Date:** 2026-12-08 · **RFC:** [implementation plan](../rfcs/2026-12-redesign-implementation-plan.md) · **Implementation:** not started

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target · **Last verified:** 2026-12-08

## Context

The redesign changes the database and every screen. Releasing it in parts
would ship a product that is half one thing and half the other.

## Decision

1. The next production release waits until P0 to P9 are done and
   verified. Work lands on `preview`.
2. Until that release, migrations may break compatibility; the
   expand-then-contract practice resumes after it. Merged migrations are
   still never edited.
3. Urgent production fixes use the [hotfix path](../runbooks/hotfix.md).
4. A card verified on `preview` counts as complete and moves to Done at
   release.
5. Before release the whole migration is rehearsed on a copy of production
   data, and a backup is taken.

## Consequences

- **Good:** no compatibility layers; one coherent product ships.
- **Bad:** one very large release; rollback means restoring the database;
  production gets no improvements meanwhile.
- **Rules out:** partial releases and per-screen release flags.

## Verification

A written rehearsal result and backup before the release pull request.
