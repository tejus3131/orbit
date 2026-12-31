<!-- The structure every Orbit PR follows. The `pr-prep` skill
     (.agents/skills/pr-prep/SKILL.md) is the routine that fills this in. -->

Card: #

<!-- The Orbit board card this PR delivers (docs/process/README.md).
     Every PR starts from a Ready card; cite it here and in each commit. -->

## What & why

<!-- One paragraph: what changed, and the user-visible or system-visible
     reason. If this closes an issue, link it. If it follows a discussion
     or decision, link the ADR / issue / comment. -->

## Area(s) touched

<!-- Check what applies; delete what doesn't. Evidence is REQUIRED per
     area — an unchecked area means the reviewer has to ask for it. -->

- [ ] **UI** — screen recording or screenshots attached (before → after),
      light + dark mode both shown (`pnpm pr:pictures <this PR> <files>`,
      never a branch for pictures)
- [ ] **Server / data** — explanation of the data path + tests added or
      updated; `supabase db reset` passes locally
- [ ] **MCP** — tools tested against the local stack; tool docs
      (`src/routes/docs/mcp.tsx`) updated for any schema/behavior change
- [ ] **Migrations** — guard note written (why the migration is safe,
      what it does to existing rows); `supabase/migrations/**` diff explained
- [ ] **Docs** — `docs/**` updated in the same PR if this change makes any
      doc untrue (`docs/runbooks/ci-cd.md` for workflow changes, ADR for new decisions)

## Self-review checklist

<!-- Run the pr-prep skill for the full routine; this is the summary. -->

- [ ] `pnpm preflight` green before committing (`pnpm preflight:full` if
      this touches server/DB code or `supabase/functions/`)
- [ ] Each commit is self-sufficient and does ONE thing
- [ ] No layer contract violated (`docs/architecture/layers/`) — if it touches a
      boundary, the contract doc is cited above
- [ ] The canonical test still holds (a one-row change updates every
      surface in one frame, zero resyncs)
- [ ] No secrets, no new provider credentials in PR-triggered CI (ADR-15)
- [ ] PR is reviewable in one sitting (< ~400 changed lines); if not,
      split it

## Definition of Done

<!-- From docs/process/README.md §3. The card moves to Verified only when
     every box is checked. -->

- [ ] The card's acceptance criteria are demonstrated (video or test),
      each one named above, on preview once this deploys
- [ ] Docs updated in this PR: every item in the card's _Docs impact_
- [ ] Telemetry is visible for the new behaviour (or N/A, with reason)
- [ ] No budget regressions (`docs/standards/performance-rules.md`)

## Risks & rollout

<!-- What could this break? How would we notice? Feature flag? Migration
     ordering? Deploys to preview first (automatic), so mention what to
     check on preview before this reaches main. -->
