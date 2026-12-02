# ADR-0017: Typed flag boundary and server-gated developer playground

**Status:** Accepted; playground access mechanism superseded by ADR-0019 · **Date:** 2026-11-27 · **RFC:** none (contract: [`feature-flags-and-ui-playground.md`](../standards/feature-flags-and-ui-playground.md)) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

ADR-0008 selected PostHog for flags, and the redesign docs require flagged
surfaces, but did not define flag ownership, defaults, SSR behavior, or how
developers compare variants. A client-only check can flash a surface
before hydration and cannot protect a route. PostHog's edge guidance also
means a process-local SDK cache cannot be assumed on Cloudflare Workers.

## Decision

Define and consume flags through an Orbit-owned typed registry and
provider boundary. Every flag declares its purpose, finite value set, safe
fallback, evaluation scope, owner, expiry/review date, and rollback
behavior. Release flags fall back to the existing UI; playground access
falls back to deny; operational flags declare their safe/degraded behavior
individually. Evaluate the values needed for a request before SSR, keep
them request-scoped, and bootstrap only the matching client values with
the same distinct ID. Validate the PostHog evaluation and billing strategy
on the actual Worker before choosing remote evaluation or shared caching.
Never use a browser flag as authorization or as a replacement for RLS.
Keep PostHog on its no-card Free tier: usage stops at free limits. Measure
flag request volume and preserve safe fallbacks for quota exhaustion.
Person targeting is the default for developer access and personal UI. For
workspace-specific UI, evaluate as the authenticated person while passing
the verified active workspace UUID as a transient person-property
override. Exact workspace conditions use 100% rollout; PostHog percentage
rollouts remain person-bucketed and cannot ensure one variant per
workspace. PostHog Group Analytics is paid and excluded by ADR-0008's
strict $0 rule. If workspace-randomized experiments become necessary,
assignment and analysis must use a separately designed Orbit-owned
mechanism rather than a PostHog group experiment.

The developer playground is a server-gated `/playground/*` route family.
It returns the normal 404 before rendering or loading data for
unauthorized accounts. Access comes from a server-verifiable developer
permission; an authenticated account's server-evaluated PostHog permission
flag may manage the preview cohort, but client-side flags are never
trusted and flags do not protect confidential data or bundled code. The
gallery compares production components and variants using synthetic
fixtures. Gallery selection is separate from production rollout and
experiment assignment.

_The access mechanism in the paragraph above was replaced on 2026-11-27 by
ADR-0019 (environment-gated access). The rest of this ADR stands._

## Consequences

SSR and browser render the same decision without a variant flash. Flag
evaluation failures remain on each flag's declared safe path. Server
functions and database policies continue enforcing access independently.
The component gallery can grow by component/surface page without a
parallel implementation or additional hosting product. Temporary flags
carry cleanup work; experiments remain off until separately justified by
the data-playbook criteria.

## Verification

State on 2026-12-01: **done.** The typed registry and provider boundary
are in `src/lib/flags/` (`registry.ts`, `evaluate.ts`, `provider.ts`,
`snapshot.ts`, `client.ts`); the registry holds no flags yet
(`FLAGS = {}`, `src/lib/flags/registry.ts:56`). The `/playground/*` routes
exist under `src/routes/playground/` with a server-side guard; its access
rule is ADR-0019's.
