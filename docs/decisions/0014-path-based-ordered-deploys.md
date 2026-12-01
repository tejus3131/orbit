# ADR-0014: Path-based deploys, ordered

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

_Not recorded in the original ADR._

## Decision

CI inspects changed paths and deploys in order: migrations → edge
functions → worker. Schema lands before code; the app is already
deploy-order-tolerant (see the 0032 fallback in `snapshot()`). The
changed-paths window is "since the last successful deploy of the
environment" — a failed deploy self-heals on the next merge (ci-cd.md
W2/W3).

## Consequences

Docs-only PRs deploy nothing. A migration-only PR doesn't rebuild the
worker. The order is a rule — code that requires a migration ships in the
same merge, never before it.

## Verification

State on 2026-12-01: **done.** `.github/workflows/deploy-preview.yml`
computes the legs with `dorny/paths-filter` against the last successful
deploy (header comment and the `changes` job), skips the deploy job when no
leg changed, and runs the steps in order: push migrations (line 183),
deploy the `mcp` function (line 195), deploy the worker (line 226).
`deploy-prod.yml` follows the same order.
