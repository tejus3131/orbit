# ADR-0016: Frozen design token layer

**Status:** Superseded by ADR-0035; token prefix by ADR-0018 · **Date:** 2026-11-27 · **RFC:** none (pre-RFC process) · **Implementation:** partial

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

The UI redesign (phase 6) needs its visual decisions made _before_
component code moves, or every contributor re-derives taste per PR. Two
sourced research reports (`docs/research/`) were filtered into
adopt/adapt/skip findings (`docs/product/design-findings.md`), and the adopted
numbers were frozen as tokens (`docs/standards/design-system.md`).

## Decision

`docs/standards/design-system.md` is the single source of truth for visual values:
color (OKLCH; warm/cool gray and indigo/violet accent as named experiment
axes until the playground picks), typography (Inter, 1.5 line-height,
708px measure, no 700 weight), spacing (8px grid), radius (semantic
aliases), motion (the 100/200/300ms budget; rbd + Notion + Linear curves;
spring easing reserved for completion moments; `prefers-reduced-motion`
globally), and elevation (two levels). Components read tokens; they never
hardcode. A value that doesn't exist gets added to the token file first.

## Consequences

Token changes reopen this decision and require a new ADR in the same PR.
The experiment axes (gray, accent) resolve by feel in the playground, and
their resolution is recorded as a new ADR that supersedes the relevant
part of this one — not a silent edit. The token layer is CSS-first (custom
properties); Tailwind 4 reads the same values via `@theme`, so there is
exactly one place a color lives.

_The original text allowed "an explicit amendment line here" as an
alternative to a new ADR. Since the 2026-12-01 split, amendments are new
ADRs; the 2026-11-29 prefix amendment became ADR-0018._

## Verification

Done when no component or route hardcodes a value the token layer defines.

State on 2026-12-01: **partial.** The token layer exists
(`src/styles/tokens.css`, `--orb-*` custom properties) and the `ui/`
primitives read it (`src/components/ui/Button.tsx`, `Surface.tsx`,
`Badge.tsx`, `Input.tsx`). Most views still hardcode Tailwind palette
classes (`bg-neutral-*`, `text-indigo-*`, …): 46 files under `src/routes`
and `src/components` match, including the app shell (`src/App.tsx`).
Audit finding A-55.
