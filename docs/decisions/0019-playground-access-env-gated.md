# ADR-0019: Developer playground access is environment-gated

**Status:** Accepted; supersedes the playground access mechanism in ADR-0017 · **Date:** 2026-11-27 · **RFC:** none · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

_Recorded on 2026-11-27 as an in-place amendment to ADR-17; moved into its
own ADR when `docs/decisions/README.md` was split on 2026-12-01. The decision is
unchanged._

## Context

ADR-0017 gated `/playground/*` with a server-evaluated PostHog permission
flag. The only developer cohort is the maintainer, and the preview
deployment is already private behind Cloudflare Access (ADR-0013).

## Decision

Instead of a server-evaluated PostHog permission flag, playground access
is **environment-gated**: the preview deployment is already Cloudflare
Access-gated to the maintainer, so it IS the developer cohort, and
production always returns the normal 404 (`VITE_APP_ENV` is baked at build
time; a runtime failure cannot open the gate). The check stays server-side
in every route's preload and fails closed.

The typed flag boundary itself is unchanged — permission flags remain a
supported kind for future per-account cohorts; the registry simply holds
no flags until the first redesign release flag registers with the PR that
consumes it.

## Consequences

One less PostHog dependency and no flag-metadata setup for a one-person
cohort, at zero security cost (the flag was never the security boundary;
Cloudflare Access and RLS are).

## Verification

State on 2026-12-01: **done.** `src/routes/playground/guard.ts:23`
allows access only in dev or when `VITE_APP_ENV === 'preview'`; production
gets the normal 404. Covered by `src/routes/playground/guard.preload.test.tsx`
and `src/routes/playground/playground.test.tsx`.
