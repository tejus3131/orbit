# ADR-0006: Outbox engine semantics unchanged

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

The engine implements the Figma write model: instant local apply, guards
against unacked conflicts, ACK, echo retirement, provisional remote ops
with TTL revert. It is the asset, not the debt.

## Decision

Semantics are locked. Only the payload shapes move (entity keys instead of
snapshot keys — ADR-0001).

## Consequences

No CRDTs (conflict surface is position/ordering, already handled by the
outbox plus last-write-wins). No bought sync engine (they'd discard the
write path and need a container host — see ADR-0009).

## Verification

State on 2026-12-01: **done** for the decision itself — the engine's four
rules (local apply never blocked, guards until echo, ACK = the server
call's resolution, independent ops) are in `src/lib/sync/engine.ts` (header
comment and `PendingOp`/`OpSpec`), and op kinds live in the registries
(`src/lib/board-ops.ts`, `src/lib/workspace-ops.ts`).

The payload move it permits has not happened: the engine still merges
`BoardSnapshot`-shaped views (`src/lib/sync/board.ts` imports `BoardSnapshot`).
That work is tracked under ADR-0001.

The outbox is in-memory only (`src/lib/sync/engine.ts`), so queued writes do not
survive a reload. ADR-0006 does not decide durability; that gap is audit
finding A-41.
