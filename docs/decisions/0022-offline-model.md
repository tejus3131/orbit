# ADR-0022: The offline model — what queues, how conflicts resolve, and how queued data is kept

**Status:** Accepted · **Date:** 2026-12-04 · **RFC:** [offline model](../rfcs/2026-12-offline-model.md) · **Implementation:** not started

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target · **Last verified:** 2026-12-04

## Context

"Offline-friendly" was claimed but not defined. Cached boards are
readable offline, but queued edits live in memory and are lost on reload
or tab close, and nothing says which actions should work offline or what
happens when a queued change conflicts with a teammate's.

## Decision

The maintainer accepted the RFC and its suggested answers on 2026-12-04.
The RFC's capability matrix and conflict policy are part of this
decision.

1. **Per action, offline is one of three things:** queued, local-only
   (cached data), or disabled with the reason shown. Access changes,
   invites and sign-in are never queued. MCP is online-only.
2. **Conflicts:** field edits are last-writer-wins by field; moves are
   rebased against the current neighbours when sent; an op whose target
   was deleted, resolved or made inaccessible is rejected with an
   actionable message and not retried.
3. **Queue limits:** at most 7 days old and 500 ops, with a warning at 400.
4. **Deletes queue** offline; deleting something already gone reports
   that and counts as resolved.
5. **Retried creates are deduplicated** by partial unique indexes on
   `client_op`.
6. **Security:** the queue is per user. It is kept when a session
   expires and purged on explicit sign-out.

This adds the persistence that ADR-0006 left open. It does not change
ADR-0006's engine semantics.

## Consequences (good, bad, and what this rules out)

- **Good:** an edit made offline survives a reload, and every action has
  a stated offline behaviour.
- **Bad:** a same-field edit made offline can overwrite a teammate's
  newer one without a merge prompt.
- **Bad:** the unique indexes need a migration that first makes existing
  duplicate `client_op` values unique (amended by ADR-0023: the stamp is
  cleared on later rows; no row is deleted).
- **Ruled out:** CRDTs, a bought sync engine, a conflict-merge dialog,
  offline MCP, and queuing access decisions.

## Verification (how we'll know it's implemented: test, metric, query)

- Cards #144–#151 implement it. Offline edits survive a reload; a
  retried create produces one row; a Playwright network matrix covers
  each conflict row.
- Each feature spec states the offline class of its actions;
  [offline and PWA](../product/features/offline-and-pwa.md) holds the
  matrix.
