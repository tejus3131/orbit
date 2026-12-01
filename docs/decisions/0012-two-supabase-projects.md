# ADR-0012: Two Supabase projects; migrations are the only schema path

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

Supabase free has no branching; free tier allows two active projects.

## Decision

Project 1 = prod, project 2 = preview. Local dev uses the CLI stack
(`supabase start`, `db reset`). Schema changes happen **only** through
migration files, applied by CI in order (preview on merge, prod on
release). No dashboard edits, no ad-hoc SQL on either project, ever.

## Consequences

"Branching" is migration discipline, not infrastructure. A weekly cron
pings the preview project so free-tier pausing never bites. The
two-project limit is the free-tier ceiling — a third environment would
need a paid plan or the local stack.

## Verification

State on 2026-12-01: **done** for what the repo can show. Both deploy
workflows apply migrations with `supabase db push`
(`.github/workflows/deploy-preview.yml:183`,
`.github/workflows/deploy-prod.yml:176`). The weekly ping is
`.github/workflows/keep-alive.yml` (Mondays 04:17 UTC). "No dashboard
edits" is a practice, not something code can prove.
