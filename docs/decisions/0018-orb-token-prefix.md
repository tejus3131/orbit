# ADR-0018: Design token prefix `--fd-*` → `--orb-*`

**Status:** Accepted; supersedes the token prefix in ADR-0016 · **Date:** 2026-11-29 · **RFC:** none · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

_Recorded on 2026-11-29 as an in-place amendment to ADR-16; moved into its
own ADR when `docs/decisions/README.md` was split on 2026-12-01. The decision is
unchanged._

## Context

The product was renamed from Flowdeck to Orbit. The frozen token layer
(ADR-0016) used the prefix `--fd-*`, which carried the old product's
initial.

## Decision

Rename the token prefix `--fd-*` → `--orb-*`, together with the Tailwind
`@theme` mappings and the semantic `fd-*` utility and class names. No
values change; this is a mechanical rename of names only, verified by the
same tests.

## Consequences

The frozen-value contract of ADR-0016 is unchanged: components read
tokens, never hardcode.

## Verification

State on 2026-12-01: **done.** `src/styles/tokens.css` defines `--orb-*`
custom properties, and no `--fd-` name remains in `src/` (the only
mention is the history note in `src/lib/brand.ts:12`).
