# ADR-0043: Orbit has one colour

**Status:** Accepted · **Date:** 2026-12-29 · **Implementation:** partial (two unused columns are still in the database)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-29

## Context

ADR-0035 gave each workspace a colour, and each person their own for it. It
shipped in 0.6.0. In use it was one more setting that nobody needed, and Orbit
looked like a different product from one workspace to the next.

## Decision

- **Butter yellow is the only colour.** No picker, for a workspace or a person.
- **The tokens are written out** in `src/styles/tokens.css`. The code that made
  them from a hue is gone.
- **The title bar of the installed app is the page's background**, near black or
  near white with the theme. A yellow bar took too much attention.
- The rest of ADR-0035 stays: calm surfaces, tested contrast, fixed status,
  priority and tag colours, elevation, motion and icons.

## Consequences (good, bad, and what this rules out)

- Good: one look, fewer settings, and no colour to fetch before the first paint.
- Whoever picked a colour in 0.6.0 is back on butter.
- `workspaces.colour` and `person_prefs` stay for one release. A deploy changes
  the database first, and the version that is live until then still reads them.
  The release after that one drops them, with `set_workspace_colour`,
  `set_my_workspace_colour` and their triggers.

## Verification (how we'll know it's implemented: test, metric, query)

`src/styles/tokens.test.tsx` checks the contrast. `src/lib/theme.test.tsx` checks
the title bar.
