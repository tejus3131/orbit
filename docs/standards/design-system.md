# Orbit design system — the frozen token layer

**Type:** Reference  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-27  
**Last verified:** 2026-12-03  
**Describes:** current  
**Review trigger:** any token change (ADR-grade; gets a decisions/ ADR too)  
**Purpose:** The frozen visual token layer (ADR-16) UI changes must read.

The playground experiments _within_ these tokens; nothing ships that
invents a new value. Every number traces to [`design-findings.md`](../product/design-findings.md)
or [`research/`](../research/). The axes still open — gray, accent,
elevation, spring, type density — resolve through the variants defined in
[`design-playground.md`](./design-playground.md). Changes to this file are
ADR-grade: they reopen decisions, so they get a line in `docs/decisions/README.md` too.

**Implemented:** the values below are real — `src/styles/tokens.css`
carries them as `--orb-*` custom properties (light, dark, and the
`[data-gray="cool"]` P1-B swap), `src/app.css` maps them into Tailwind's
theme (`bg-orb-bg`, `text-orb-sm`, `rounded-orb-md`… read the same
variables), and `src/components/ui/` holds the shared primitives that
consume them. The playground imports those primitives
(`src/routes/playground/component-registry.tsx`); production surfaces
adopt them as the redesign lands — none imports them yet. The P-variants
render by flipping data attributes, not by copying values.

## Color

Built in OKLCH (Tailwind 4 native; Stripe's finding: HSL lightness is
perceptually broken). Two grays are the P1 experiment: **warm**
(Notion's calm — the current `:root` default) vs **cool** (the
`[data-gray="cool"]` swap in `src/styles/tokens.css`). The playground
renders both; whichever wins by feel becomes the default and the other
stays as a one-token swap.

```css
:root {
  /* text — warm variant (P1-A) */
  --orb-text: oklch(0.22 0.01 80); /* ≈ #37352f, Notion's warm near-black */
  --orb-text-2: oklch(0.45 0.01 80); /* secondary */
  --orb-text-3: oklch(0.62 0.01 80); /* placeholders, timestamps */
  /* text — cool variant (P1-B): same lightness, hue 250, chroma 0.002–0.008 */

  /* surfaces — light */
  --orb-bg: oklch(1 0 0); /* page */
  --orb-bg-1: oklch(0.975 0.002 80); /* raised: cards, inputs */
  --orb-bg-2: oklch(0.95 0.003 80); /* hover, wells */
  --orb-line: oklch(0.91 0.003 80); /* borders */

  /* accent — indigo (P2 tests indigo vs violet) */
  --orb-accent: oklch(0.55 0.21 275); /* ≈ current indigo-600 */
  --orb-accent-hover: oklch(0.6 0.21 275);
  --orb-accent-tint: oklch(0.96 0.03 275); /* selected rows, focus wells */

  /* semantic — rationed */
  --orb-danger: oklch(0.62 0.22 25); /* errors only */
  --orb-success: oklch(0.65 0.17 150); /* done-column tint, completion pulse */
}
.dark {
  /* dark surfaces follow Linear's ladder: 0.11 → 0.14 → 0.17 → 0.20 L */
  --orb-bg: oklch(0.145 0.004 260);
  --orb-bg-1: oklch(0.17 0.004 260);
  --orb-bg-2: oklch(0.2 0.005 260);
  --orb-line: oklch(0.24 0.005 260);
  --orb-text: oklch(0.95 0.004 260);
  --orb-text-2: oklch(0.72 0.005 260); /* secondary */
  --orb-text-3: oklch(0.56 0.005 260); /* placeholders, timestamps */
  --orb-accent: oklch(0.68 0.19 275); /* lighter for dark-bg contrast */
  --orb-accent-hover: oklch(0.72 0.19 275);
  --orb-accent-tint: oklch(0.3 0.06 275); /* selected rows, focus wells */
  --orb-danger: oklch(0.7 0.19 25);
  --orb-success: oklch(0.72 0.15 150);
}
```

**Tag chips** (the OKLCH payoff): 8 hues at fixed L/C, lightness-stepped
per theme — perceptually even, no "yellow looks brighter than blue":

```css
/* light */
--orb-tag-1: oklch(0.75 0.14 25); /* amber   */
--orb-tag-2: oklch(0.75 0.14 80); /* lime    */
--orb-tag-3: oklch(0.75 0.14 145); /* green   */
--orb-tag-4: oklch(0.75 0.14 195); /* sky     */
--orb-tag-5: oklch(0.75 0.14 250); /* blue    */
--orb-tag-6: oklch(0.75 0.14 300); /* violet  */
--orb-tag-7: oklch(0.75 0.14 340); /* pink    */
--orb-tag-8: oklch(0.75 0.14 60); /* gold    */
/* dark — one lightness step down (0.70) so chips hold contrast on
   dark surfaces without washing out */
--orb-tag-1: oklch(0.7 0.13 25);
--orb-tag-2: oklch(0.7 0.13 80);
--orb-tag-3: oklch(0.7 0.13 145);
--orb-tag-4: oklch(0.7 0.13 195);
--orb-tag-5: oklch(0.7 0.13 250);
--orb-tag-6: oklch(0.7 0.13 300);
--orb-tag-7: oklch(0.7 0.13 340);
--orb-tag-8: oklch(0.7 0.13 60);
```

**60/30/10 discipline:** grays carry ~60% (surfaces, text), secondary
surfaces ~30%, accent ≤10% — links, primary buttons, focus, selection.
Danger/success appear only in their semantic roles.

## Typography

One family: **Inter** (variable). Notion's calm is one-font + 1.5
line-height + a reading measure; we inherit all three.

| Token             | Value                                                | Use                                           |
| ----------------- | ---------------------------------------------------- | --------------------------------------------- |
| `--orb-font`      | `'Inter Variable', Inter, -apple-system, sans-serif` | everything                                    |
| `--orb-text-xs`   | 11px / 1.45                                          | badges, timestamps                            |
| `--orb-text-sm`   | 13px / 1.5                                           | card titles, body default (P4 tests 13 vs 14) |
| `--orb-text-base` | 14px / 1.5                                           | drawer body, chat messages                    |
| `--orb-text-lg`   | 16px / 1.4                                           | drawer title, section heads                   |
| `--orb-text-xl`   | 20px / 1.3                                           | page titles                                   |
| `--orb-measure`   | 708px                                                | description/comment reading width             |
| `--orb-mono`      | `ui-monospace, SFMono-Regular, monospace`            | code chips                                    |

Weights: 400 body, 500 emphasis/labels, 600 titles. No 700 — Inter at
600 reads bold enough and stays calm. In `src/styles/tokens.css` each
scale step is a `-size`/`-lh` pair (`--orb-text-sm-size`,
`--orb-text-sm-lh`…); `src/app.css`'s `@theme` maps each pair into its
`text-orb-*` utility with the line-height attached.

## Spacing & radius

Canva's 8px grid, Notion's semantic radius aliases. `md`/`lg` (10/14)
sit between the research suggestions (8/12/16) and Notion's 12; `sm`
(6) reads tighter than both — chips and inputs get the smallest radius
so they stay crisp at small sizes. The findings filter overrules the
research here on feel; the playground's P-variants stress-test these
before any component adopts them.

```css
--orb-space-1: 4px;
--orb-space-2: 8px;
--orb-space-3: 12px;
--orb-space-4: 16px;
--orb-space-5: 24px;
--orb-space-6: 32px;
--orb-radius-sm: 6px; /* inputs, chips */
--orb-radius-md: 10px; /* cards, popovers */
--orb-radius-lg: 14px; /* drawer, modals */
--orb-radius-full: 999px; /* avatars, pills */
```

Tailwind carries the grid as `p-orb-1…6` / `gap-orb-*` / `m-orb-*`
utilities (`--spacing-orb-*` in `app.css`'s `@theme`), so the same custom
properties drive every spacing utility. Micro-spacing below the grid —
a badge's 2px vertical inset is the current example — is the one
deliberate exception: it rides Tailwind's default scale rather than
inventing a token for a sub-grid value.

## Motion

The frozen budget (NN/g durations; rbd/Linear/Notion curves; the
frequency rule):

```css
--orb-dur-1: 100ms; /* feedback: hovers, toggles, chip states */
--orb-dur-2: 200ms; /* displacement, exits */
--orb-dur-3: 300ms; /* drawer/popover enters */
--orb-ease-out: cubic-bezier(0.16, 1, 0.3, 1); /* enters — Notion */
--orb-ease-panel: cubic-bezier(0.32, 0.72, 0, 1); /* drawer/overlay motion — Linear */
--orb-ease-move: cubic-bezier(0.2, 0, 0, 1); /* drag displacement — rbd */
--orb-ease-drop: cubic-bezier(0.2, 1, 0.1, 1); /* drop settle — rbd */
--orb-ease-spring: cubic-bezier(0.45, 1.45, 0.8, 1); /* completion ONLY */
```

**Rules (enforced in review):**

- Enter 300ms / exit 200ms — never equal
- Zero motion on: menu open, chip hover, tab switch, keystroke feedback
- Spring easing appears only on completion moments (Done-drop, board cleared)
- Drop-settle is the one exception to the 300ms ceiling: it lerps
  **330→550ms** by drag distance (rbd) — a settle shorter than the
  displacement it follows reads as a snap.
- `prefers-reduced-motion: reduce` → all animation/transition off, globally

## Elevation

Two levels only (Linear's "felt not seen"):

```css
--orb-shadow-1: 0 1px 2px oklch(0 0 0 / 0.06); /* cards on board */
--orb-shadow-2: 0 8px 24px oklch(0 0 0 / 0.14); /* drawer, popovers */
```

Flat vs elevated cards is the P2 experiment; both use these two shadows.
Dark overrides both alphas — `--orb-shadow-1: 0 1px 2px oklch(0 0 0 / 0.3)`
and `--orb-shadow-2: 0 8px 24px oklch(0 0 0 / 0.5)` — in the `.dark`
block of `src/styles/tokens.css`.

Tailwind carries the budget as `duration-orb-1…3` / `ease-orb-*`
utilities (`--transition-duration-orb-*` in `app.css`'s `@theme`).

## Component tokens (the contract)

Components read tokens; they never hardcode. The checklist a new
component passes: color from `--orb-*` → spacing from the 8px scale →
radius from the alias set → motion from the budget → text from the type
scale. If a component needs a value that doesn't exist, the token gets
added _here first_ — that's the freeze.

Two sources of truth, no overlap: this file owns how a component
**looks**; [`ui-data.md`](../architecture/ui-data.md) owns what it **reads**. A
component that hardcodes a color violates the token freeze; a component
that threads an entity name from a prop violates the store rule. Both
are review blockers.

Two values in the current primitives are named, documented exceptions
rather than tokens — both are ratios without a second consumer yet; the
first second consumer tokenizes them here first:

- the danger button's hover is `opacity-90` (a darken of `--orb-danger`
  by 10%, not a new color);
- the badge's tinted fill is `color-mix(… 18%, transparent)` of its hue
  token — the 18% alpha is the chip-fill recipe, one value serving all
  eight hues.

**Known follow-ups** (pre-existing, tracked here so the freeze has an
owner): raw hex values still live in `presence.ts` and `workspaces/invites.ts`'s
email HTML (`Document.tsx` now reads `brand.themeColor` from
`src/lib/brand.ts`); pre-redesign surfaces still carry `font-bold` (700)
title/label weight — `src/App.tsx`, `src/components/board/route/BoardHeader.tsx`,
`src/routes/docs/mcp.tsx`, `src/routes/mcp/authorize.tsx`,
`src/routes/u/[userId].tsx`, `src/routes/connection/[tokenId].tsx`,
`src/components/NotificationBell.tsx`, `src/components/PermissionPicker.tsx`;
`app.css` still carries pre-existing
`@apply` layers that bypass tokens (one duplicates the Input
primitive's style); `--orb-measure` has no consumer yet. Each becomes a
token-consumption PR of its own — none ship new values.
