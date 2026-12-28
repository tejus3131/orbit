# ADR-0035: The theme is generated from one hue per workspace

**Status:** Accepted · **Date:** 2026-12-08 · **RFC:** [UI foundations](../rfcs/2026-12-ui-redesign-foundations.md) · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target · **Last verified:** 2026-12-28

## Context

ADR-0016 froze a hand-written token set with an indigo accent and left
gray, accent, elevation, spring and density open. The redesign gives each
workspace its own colour (journey decisions M3 and M4), which a
hand-written set cannot do.

## Decision

- **One input:** a hue from 0 to 359. A pure function turns it into the
  accent roles and the faint tint of the neutrals, for light and dark.
  Components read role tokens and never see the hue.
- **Calm surfaces:** near white or near black. Selection is a grey. The
  bright accent is only for selection bars and borders, main buttons and
  badges, always with text or an icon.
- **Contrast is tested, not chosen:** a unit test checks every hue.
- **Fixed regardless of hue:** status, priority and tag colours.
- **Default:** butter yellow (hue 95, the brand value). The workspace owner
  sets the workspace hue; a member may override it for themselves.
- **Open axes closed:** tinted near-neutral gray, one spring (finishing
  only), one density.
- **Elevation and motion:** modelled on Material 3: three shadow levels,
  lighter surfaces higher up in dark, arrivals slower than exits. No ripple.
- **Icons:** Phosphor duotone, drawings copied into one component.

**Where it is kept:** `workspaces.colour` for the default (a trigger on the
column lets only the owner change it) and `person_prefs.colour` for a person's
own, which nobody else can read. Pages without a workspace in their address stay
in butter.

The values live in the RFC and `src/styles/tokens.css`. The `--orb-*`
prefix (ADR-0018) and "components read tokens, never hardcode" stay.

## Consequences (good, bad, and what this rules out)

- Good: any workspace colour is readable without per-colour design work.
- Good: changing theme is CSS only; no re-render or refetch.
- Bad: until each screen is rebuilt, old screens keep their indigo and
  neutral classes, so the app looks mixed on `preview`.
- Rules out: free colour pickers (any lightness), hand-tuned palettes per
  workspace, and accent-coloured reading text.

## Verification (how we'll know it's implemented: test, metric, query)

A unit test over all 360 hues for the contrast floors in the RFC; the
playground shows every part in light, dark and several hues.
