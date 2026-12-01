# ADR-0011: Branch model — `main` = prod, `preview` = integration

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

_Not recorded in the original ADR._

## Decision

`main` deploys production (protected, PR-only, `production` environment
approval). `preview` is the integration branch (protected, PR-only) that
feature branches cut from. Merging to `preview` deploys the preview
environment; `preview` → `main` (a PR) is the release.

## Consequences

Every change is seen on preview before prod. Prod releases are batched,
reviewed clicks.

**Rollback (corrected 2026-12-01).** The original text said "Rollback =
revert the merge commit". That is only half true. Reverting the release
merge commit and re-deploying rolls back the worker and the edge function.
It does **not** roll back the database: `supabase db push` only applies
migrations that are missing, it never reverts one, and ADR-0012 forbids
ad-hoc SQL on either project. A schema rollback is therefore a new forward
migration, written and shipped like any other. Releases that carry
migrations need the expand → migrate → contract order so that reverting
the code alone is safe. The step-by-step procedure is being written as
`docs/runbooks/rollback.md`.

## Verification

State on 2026-12-01: **done** for the repo side.
`.github/workflows/deploy-preview.yml` runs on pushes to `preview` and
deploys in the `preview` environment; `.github/workflows/deploy-prod.yml`
deploys in the `production` environment. Branch protection and the
`production` reviewer requirement are repository settings, not files, so
they can't be checked from code.
