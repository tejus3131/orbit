# ADR-0009: Non-goals (explicit)

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

_Not recorded separately in the original ADR._ The non-goals follow from
ADR-0006 (the outbox is the asset) and the $0 hosting constraint.

## Decision

Not adopting: CRDTs (Yjs/Automerge) — the outbox covers the conflict
surface; client SQLite/WASM — the entity store + IDB covers the read cache
at this scale; multi-tab single-writer (Notion's SharedWorker corruption
trap) — noted, deferred until multi-tab matters; bought sync engines
(PowerSync/Zero/Electric/Triplit) — they discard the write path and need
container hosting the free stack doesn't have.

## Consequences

Each non-goal has an escape hatch: the connection ceiling (ADR-0010), the
cache ceiling (version bump + re-fetch), multi-tab (a future ADR if tabs
ever share writes).

## Verification

State on 2026-12-01: **done** (held). `package.json` depends on none of
Yjs, Automerge, PowerSync, Zero, ElectricSQL, Triplit or a client SQLite
build.
