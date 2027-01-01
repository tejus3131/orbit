# RFC: UI redesign foundations — theme engine, tokens, frame, and interaction rules

**Type:** Plan · **Status:** Accepted · **Card:** #165 · **Author:** Claude, with Tejus Gupta · **Date:** 2026-12-08
**Owner:** Tejus Gupta <hello@tejusgupta.dev> · **Created:** 2026-12-08 · **Last verified:** 2026-12-08
**Describes:** target (the proposal; "Current state" is current)
**Review trigger:** a token, the theme engine, the frame, or an interaction rule changes
**Purpose:** The base every redesigned screen is built on, agreed before any screen is built.

> **How this fits (2026-12-08).** [User journeys](../product/journeys/README.md)
> say what Orbit does and where everything lives; read them first. This RFC
> is the technical and visual base underneath. Where the two disagree, the
> journeys win.

## Summary

- **Look:** near white or near black, with a faint trace of the workspace colour. Butter yellow is the default.
- **Theme:** the owner sets the workspace colour; each member may override it. Everything is generated from one hue.
- **Tokens:** type, spacing, radius, elevation, motion and states, in one place.
- **Icons and components:** one icon set, one set of parts, each shown in the playground.
- This replaces the visual decisions of ADR-0016 with [ADR-0035](../decisions/0035-generated-workspace-theme.md).

## Motivation

- Navigation is inconsistent and admin pages are hard to find (#166).
- Four shared primitives exist and no production screen uses them; most views hardcode Tailwind palette classes (`docs/architecture/layers/l5-views.md`, audit A-55).
- Secondary text fails WCAG AA contrast on every swept page (`docs/standards/accessibility.md`).
- ADR-0016 left gray, accent, elevation, spring and density undecided, and has no per-workspace colour.

## Goals and non-goals

**Goals:** tokens, theme engine, surfaces, states, motion, elevation, type, icons, spacing, components and UI code layers.

**Non-goals:** the pixels of each screen; the frame, navigation and view memory (stage 3, its own RFC); the database (the [data model](./2026-12-data-model.md), accepted); brand assets and landing content (P7). The [implementation plan](./2026-12-redesign-implementation-plan.md) owns the order.

## Current state

| Area        | Today                                                                  | Where                                                                   |
| ----------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Tokens      | `--orb-*` in OKLCH, indigo accent, 6/10/14 radius                      | `src/styles/tokens.css`                                                 |
| Light/dark  | `profiles.theme`, cookie mirror, pre-paint script, live across devices | `src/lib/theme.ts`, `src/lib/no-flash-script.ts`                        |
| Primitives  | Button, Input, Badge, Surface                                          | `src/components/ui/`                                                    |
| Right panel | Resizable 384–768px, width per device                                  | `src/lib/panel-width.ts`                                                |
| Data        | Entity store, outbox engine, IndexedDB cache, one socket               | `src/lib/entity-store.ts`, `src/lib/sync/engine.ts`, `src/lib/cache.ts` |
| Offline     | Read only                                                              | ADR-0026                                                                |

## Principles

1. **Instant first.** The sync engine already applies changes at once; the UI must not slow that down.
2. **The more often it happens, the less it moves.**
3. **Colour means something.** Black and white carry structure; accent means "act here" or "this is selected".
4. **Boring navigation, delight at completions.**
5. **Never colour, motion or sound alone.**
6. **One rule per behaviour**, the same on every screen.

## What we take from other design systems

| Source                                                                                                                                                                                                                                                                                                              | Take                                                                                                          | Leave                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| [MUI Paper](https://mui.com/material-ui/react-paper/), [dark mode](https://mui.com/material-ui/customization/dark-mode/)                                                                                                                                                                                            | Higher surfaces get lighter in dark mode; outlined (flat) is a first-class choice                             | 25 elevation steps                  |
| [MUI z-index](https://mui.com/material-ui/customization/z-index/)                                                                                                                                                                                                                                                   | One central layer list, changed together                                                                      | Its numbers                         |
| [MUI Snackbar](https://mui.com/material-ui/react-snackbar/)                                                                                                                                                                                                                                                         | One at a time, `Esc` dismisses, never for critical information                                                | Stacking                            |
| [Material 3 state layers](https://github.com/material-components/material-web/blob/main/tokens/versions/v0_192/_md-sys-state.scss)                                                                                                                                                                                  | A fixed ladder: hover, pressed, dragged get progressively stronger                                            | Opacity overlays and ripple         |
| [Material colour roles](https://github.com/material-components/material-components-android/blob/master/docs/theming/Color.md)                                                                                                                                                                                       | Components use roles; every fill has a paired "on" colour; contrast comes from lightness                      | Strong surface tints, extra accents |
| [Radix Colors](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale)                                                                                                                                                                                                                    | Each step has one job; yellow and mint take dark text                                                         | 12 steps per hue                    |
| [Linear](https://linear.app/now/how-we-redesigned-the-linear-ui)                                                                                                                                                                                                                                                    | Generate a theme from very few inputs, in a perceptual colour space; keep chrome neutral                      | A contrast input (later, if asked)  |
| [Atlassian elevation](https://atlassian.design/foundations/elevation)                                                                                                                                                                                                                                               | Four surfaces: sunken, default, raised, overlay; surface and shadow always paired                             | Nine-level z-index                  |
| [Carbon motion](https://carbondesignsystem.com/elements/motion/overview/)                                                                                                                                                                                                                                           | "Productive" motion by default, "expressive" only for key moments                                             | Six durations                       |
| [Primer](https://primer.style/product/getting-started/foundations/color-usage/)                                                                                                                                                                                                                                     | Raw values are never used in components                                                                       | Component-level tokens by default   |
| [Vercel guidelines](https://vercel.com/design/guidelines)                                                                                                                                                                                                                                                           | Animate transform and opacity only; delay spinners; concentric radius; undo or roll back optimistic writes    | —                                   |
| [NN/g response times](https://www.nngroup.com/articles/response-times-3-important-limits/), [skeletons](https://www.nngroup.com/articles/skeleton-screens/), [errors](https://www.nngroup.com/articles/error-message-guidelines/), [toasts](https://www.nngroup.com/articles/indicators-validations-notifications/) | 0.1s feels direct; nothing under 1s needs a loader; errors stay next to their source, never in a fading toast | —                                   |
| [Apple HIG feedback](https://developer.apple.com/design/human-interface-guidelines/feedback), [audio](https://developer.apple.com/design/human-interface-guidelines/playing-audio)                                                                                                                                  | Several channels for feedback; confirm only significant things                                                | —                                   |
| [WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/)                                                                                                                                                                                                                                                            | 4.5:1 text, 3:1 controls, 24px targets, a non-drag way to move things                                         | —                                   |
| [Android window classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes)                                                                                                                                                                                                 | Breakpoints at 600, 840, 1200                                                                                 | —                                   |

Material's own elevation and sound pages did not load, so nothing here rests on them. Earlier evidence in `docs/product/design-findings.md` (Linear, Notion, drag behaviour) still applies.

## Proposal

### 1. Theme engine

**Input:** one hue (0–359). Nothing else.

**Output:** the accent roles, and the faint tint of the neutrals. Status colours never change with the theme.

| Role                             | Job                                       | Light              | Dark   |
| -------------------------------- | ----------------------------------------- | ------------------ | ------ |
| `accent`                         | Primary button, checked control, progress | soft fill          | same   |
| `accent-hover`, `accent-pressed` | Its states                                | 0.035, 0.07 darker | same   |
| `on-accent`                      | Text and icons on the fill                | near black         | same   |
| `accent-strong`                  | Focus ring, selection bar and border      | L 0.59             | L 0.80 |
| `accent-text`                    | Small accent labels                       | L 0.48             | L 0.85 |

**Generation:** the fill takes the lightest lightness between 0.885 and 0.80 that can hold chroma 0.14; if none can, it takes 0.80 and the most chroma the screen can show. All other chroma values are capped to what the screen can show, so hues never shift by clipping.

**Checked** across all 360 hues on 2026-12-08: the lowest results were `on-accent` on any state of the fill 6.8:1, `accent-text` on any surface 5.1:1, and `accent-strong` on any surface 3.2:1. All pass. This check becomes a unit test.

**Presets** (a custom hue slider sits beside them and moves only the hue):

| Name                                | Hue | Fill      |
| ----------------------------------- | --- | --------- |
| Butter (default, exact brand value) | 95  | `#F4D249` |
| Peach                               | 55  | `#FEA668` |
| Coral                               | 28  | `#FEA195` |
| Rose                                | 0   | `#FE9CBA` |
| Lavender                            | 300 | `#C9ACFE` |
| Sky                                 | 235 | `#6BCAFE` |
| Sage                                | 135 | `#B0EE8E` |
| Mint                                | 170 | `#66F7CB` |

**Rules**

- A pastel fill is under 2:1 against white. It always carries a visible label or icon, and a control that needs an edge uses `accent-strong`.
- Links in text are the text colour, underlined. A dark shade of yellow reads as brown, so the accent is not used for reading text.
- Destructive actions are solid dark red with white text and an icon, so they never look like a primary button in a red or coral workspace.

#### Where the choice is stored

The columns are part of the accepted [data model](./2026-12-data-model.md):

| Column                | Meaning                                                    |
| --------------------- | ---------------------------------------------------------- |
| `workspaces.colour`   | The workspace default hue (95). Only the owner changes it. |
| `person_prefs.colour` | My own hue in this workspace. Empty means follow default.  |

- Built on 2026-12-28 (migration 0171), and taken out again on 2026-12-29 ([ADR-0043](../decisions/0043-one-colour-butter.md)). Before that: Stage 2 builds the engine and the picker, and stores nothing. The columns, their per-op functions (ADR-0005) and the live feed arrive with the work that applies the theme (stage 3).
- No new realtime channel; a change reaches open tabs on the existing feeds. The canonical test proves it.
- Rejoining returns the same profile, so your own colour comes back; account deletion erases it.
- Offline, the picker is disabled with a reason (ADR-0026).

#### Applying it

- A pure function turns a hue into custom properties. Server and browser share it. Components never see the hue.
- Light and dark both are emitted, so switching mode stays pure CSS.
- The theme follows the workspace of **what you are looking at**, not only the one selected in the switcher.
- First paint: a device cookie holds the last applied colour and the pre-paint script applies it; the server render of a workspace or board page overrides it from the data. A deep link into another workspace must not flash; the prototype proves this.
- Outside a workspace (landing, sign-in, account pages) the theme is Butter.

### 2. Neutrals and status colours

Neutrals carry the theme hue at a chroma so low it is felt more than seen; dark gets the least. Values are OKLCH lightness / chroma, with the workspace hue.

| Token     | Light        | Dark         | Used for                                        |
| --------- | ------------ | ------------ | ----------------------------------------------- |
| `bg`      | .997 / .0015 | .145 / .0015 | The page                                        |
| `surface` | .999 / .001  | .188 / .002  | Cards, inputs, popovers                         |
| `bg-1`    | .977 / .004  | .170 / .002  | Left pane, wells                                |
| `bg-2`    | .956 / .005  | .215 / .0025 | Hover, chips                                    |
| `sel`     | .936 / .006  | .258 / .003  | Anything selected: a grey, never a colour block |
| `line`    | .915 / .005  | .255 / .003  | Separators (decorative)                         |
| `line-2`  | .855 / .006  | .330 / .004  | Secondary button and input borders              |
| `text`    | .22 / .008   | .95 / .003   | Primary                                         |
| `text-2`  | .45 / .008   | .72 / .004   | Secondary                                       |
| `text-3`  | .515 / .008  | .64 / .004   | Timestamps, placeholders                        |

**Checked** over all 360 hues: every text token reaches 4.5:1 and `accent-strong` 3:1 on `bg`, `surface`, `bg-1`, `bg-2` and `sel`, in both modes (`accent-strong` dark was checked at L .82). `line` and `line-2` are not 3:1, so an input also needs its fill, label and focus ring; confirm with an accessibility review.

Status colours are fixed: danger (hue 25), warning (70), success (150), info (250), each with text, tint and solid forms. Priority and the eight tag hues are fixed too.

### 3. Typography

Inter Variable only (already self-hosted), system monospace for code.

| Token       | Size / line | Weight  | Use                             |
| ----------- | ----------- | ------- | ------------------------------- |
| `text-xs`   | 11 / 16     | 500     | Badges, counts                  |
| `text-sm`   | 12 / 16     | 400–500 | Metadata, timestamps            |
| `text-md`   | 13 / 20     | 400–500 | Navigation, buttons, menus      |
| `text-base` | 14 / 22     | 400     | Card titles, descriptions, chat |
| `text-lg`   | 16 / 24     | 600     | Pane and section titles         |
| `text-xl`   | 20 / 28     | 600     | Page titles                     |
| `text-2xl`  | 28 / 36     | 600     | Landing, empty-state headline   |

- Weights are 400, 500 and 600 only.
- Counts and times use tabular figures.
- Reading text is at most 708px wide.
- Inputs are 16px on touch devices, so phones don't zoom.
- Sizes are set in `rem`, so the user's browser setting works.

### 4. Spacing, sizing, radius

**Spacing** (4px base): 2, 4, 8, 12, 16, 24, 32, 48. Inside a control 8; between related items 8–12; between sections 24.

| Thing                                   | Size                             |
| --------------------------------------- | -------------------------------- |
| Control height: small / default / large | 28 / 32 / 40                     |
| Minimum target: pointer / touch         | 24 / 44                          |
| Navigation row                          | 32 (44 on touch)                 |
| Icons                                   | 16 (default), 20 (rail, headers) |
| Avatars                                 | 20 / 24 / 32                     |
| Board column                            | 280                              |
| Left pane / rail                        | 248 / 56                         |
| Right pane                              | 440 default, resizable 384–768   |
| Dialog width                            | 400 / 560                        |

**Radius** (tighter than today): chip 4, control 6, card and popover 8, dialog and sheet 12, avatar and pill full. A child's radius is never larger than its parent's.

**Density:** one density at launch.

### 5. Elevation and layers

Modelled on Material 3: the higher a thing sits, the lighter its surface (in dark) and the softer and wider its shadow.

| Level | Shadow     | Used by                             |
| ----- | ---------- | ----------------------------------- |
| 0     | none       | Page and panes (separated by lines) |
| 1     | `shadow-1` | Cards at rest                       |
| 2     | `shadow-2` | Menu, popover, toast, dragged card  |
| 3     | `shadow-3` | Dialog, sheet                       |

Each shadow has two layers (a tight edge and a soft spread). In dark mode shadow barely shows, so levels 1 to 3 also step lighter and keep a 1px line. A docked right pane is not floating, so it gets a line, not a shadow.

**Layer order**, one list:

| Layer                    | z-index |
| ------------------------ | ------- |
| Content                  | 0       |
| Sticky headers           | 10      |
| Overlaying panes (phone) | 20      |
| Drag ghost               | 30      |
| Scrim, dialog            | 40, 50  |
| Menu, popover            | 60      |
| Toast                    | 70      |
| Tooltip                  | 80      |

Use the native `<dialog>` and `popover` top layer wherever possible; it removes most stacking bugs.

### 6. Interaction states

Every interactive component has all that apply:

| State                        | Look                                                       |
| ---------------------------- | ---------------------------------------------------------- |
| Rest                         | Base                                                       |
| Hover (pointer devices only) | `surface-hover`, or `accent-hover` on fills; no motion     |
| Pressed                      | One step stronger                                          |
| Keyboard focus               | 2px `accent-strong` outline, 2px offset, never removed     |
| Selected / current           | `sel` grey **and** an accent bar, border or check          |
| Disabled                     | Muted, and says why on hover or tap when it is not obvious |
| Pending (not yet confirmed)  | A small sync mark; the item stays usable                   |
| Failed                       | Danger line and icon on the item, with Retry and Discard   |
| Dragging                     | Level 2, follows the pointer exactly                       |
| Drop target                  | The gap opens where it will land                           |

Entities in text (person, team, card, board, list, tag, priority) use one chip component everywhere (#264).

### 7. Motion

Material 3's idea: things arrive quickly and settle gently, leave faster than they came, and grow from where they were opened. [Feel](../product/journeys/feel.md) says what moves; these are the values.

| Token         | Value                         | For                                |
| ------------- | ----------------------------- | ---------------------------------- |
| `dur-1`       | 100ms                         | pressed and checked; menus leaving |
| `dur-2`       | 150ms                         | menus and popovers arriving        |
| `dur-3`       | 200ms                         | dialogs, panel and toasts leaving  |
| `dur-4`       | 300ms                         | dialogs, panel and toasts arriving |
| `dur-finish`  | 420ms                         | finishing a card                   |
| `dur-glow`    | 1.8s                          | someone else's change, once        |
| `ease-out`    | `cubic-bezier(.05,.7,.1,1)`   | arriving (emphasized decelerate)   |
| `ease-in`     | `cubic-bezier(.3,0,.8,.15)`   | leaving (emphasized accelerate)    |
| `ease-move`   | `cubic-bezier(.2,0,0,1)`      | cards making room, remote moves    |
| `ease-drop`   | `cubic-bezier(.2,1,.1,1)`     | drop settle, 330–550ms             |
| `ease-spring` | `cubic-bezier(.45,1.45,.8,1)` | finishing only, the one spring     |

Hovers, the palette and tab or board switches have none. No ripple. Only position, size and opacity animate. Reduced motion turns all of it off.

Sound, feedback wording, panes and navigation are behaviour, so they live with the journeys: [Feel](../product/journeys/feel.md), [Where things live](../product/journeys/screens.md), [Navigation](../product/journeys/navigation.md), [Commands](../product/journeys/commands.md).

### 8. Icons

[Phosphor](https://phosphoricons.com) duotone (MIT), 16px by default and 20px in the rail and headers. We copy the drawings we use into one `Icon` component: no dependency, nothing unused in the bundle, and the set can change in one file. An icon never stands alone without an accessible name. Emojis people type stay; emojis used as interface icons go as each screen is rebuilt.

### 9. Components

| Group   | Components                                                                                                                           | Built in |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| Base    | Button, icon button, input, textarea, checkbox, switch, radio, select, slider (hue), avatar, badge, chip, tooltip, spinner, skeleton | stage 2  |
| Overlay | Menu, popover, dialog, sheet, toast                                                                                                  | stage 2  |
| Shared  | Tabs, entity chip, empty and error states, colour picker                                                                             | stage 2  |
| Frame   | Frame, pane, pane header, nav item, breadcrumb, command palette                                                                      | stage 3  |
| Product | Card face, column, composer, comment, activity line, filter bar                                                                      | stage 4  |

Each ships with its states, light and dark, several hues, keyboard behaviour, a playground page and a test. Behaviour is built on native elements first (`<dialog>`, `popover`); no headless library unless it works with Solid 2.

### 11. Components

| Group      | Components                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Base       | Button, icon button, input, textarea, checkbox, switch, radio, select, slider (hue), avatar, badge, chip, tooltip, spinner, skeleton |
| Overlay    | Menu, popover, dialog, sheet, toast, command palette                                                                                 |
| Navigation | Frame, pane, pane header, nav item, tabs, breadcrumb                                                                                 |
| Product    | Entity chip, card face, column, composer, comment, activity line, empty state, filter bar, colour picker                             |

Each ships with: all states, light and dark, at least three hues, keyboard map, a playground page and a test. One icon set (#169); check its Solid 2 support before choosing. Behaviour is built on native elements first; adopt a headless library only if it works with Solid 2.

### 10. UI code layers

Each layer imports only from the ones above it.

| Layer              | Holds                                                 | Home                         |
| ------------------ | ----------------------------------------------------- | ---------------------------- |
| Tokens             | Custom properties                                     | `src/styles/tokens.css`      |
| Theme engine       | Hue to properties; pure                               | `src/lib/accent` (new)       |
| Primitives         | Base and overlay components; no data                  | `src/components/ui/`         |
| Navigation         | History, view memory; the only code touching history  | `src/lib/nav` (new)          |
| Commands           | One registry of actions                               | `src/lib/commands` (new)     |
| Frame              | Panes, overlay rules, toasts                          | `src/components/frame` (new) |
| Product components | Read the store by id (`docs/architecture/ui-data.md`) | `src/components/`            |
| Routes             | Wiring only                                           | `src/routes/`                |

A lint check that blocks raw palette classes arrives with the first rebuilt page (stage 4).

### 11. Keeping it fast

- **The frame never remounts.** Left and right panes sit above the router outlet, so changing boards redraws only the middle.
- **Views read the store by id** and write through the op registries. No new fetch paths.
- **The right pane gets its own data** (foundation 2): a board-scoped source shared by reference count on the existing socket.
- **Warm opens come from the cache** (performance rules 1 and 6); hovering a card or board warms it.
- **Theme changes are CSS only:** no re-render, no refetch.
- **Budgets:** interaction to next paint under 200ms at p75 (aim 100ms); warm pane open under 100ms; current bundle budgets (`scripts/check-bundle.mjs`) still hold; palette, colour picker, emoji picker and settings load lazily; long lists stay windowed.
- Each new open path gets a perf mark.

## Security and isolation

- The hue is a bounded integer, never a string of CSS.
- Colour writes go through row-level security and per-op functions; no policy gets wider.
- The pre-paint script stays a constant that the CSP hashes; it reads only numbers from the cookie and validates them.

## Accessibility

WCAG 2.2 AA is the target. Automated: the contrast test over all hues, and the existing axe gate run in light and dark with at least Butter and one cool hue. The `color-contrast` allow-list entry should be removed as screens move.

## Migration and rollout

- No per-screen flags: new screens replace old ones on `preview`, and everything ships in one release ([ADR-0034](../decisions/0034-one-release-after-the-redesign.md)).
- Stage 2 changes the values behind the existing `--orb-*` names. The few places already on them (status pages, panel errors, docs tables, the playground) take the new look; every other screen looks as today until stage 4 rebuilds it.

## Alternatives considered

| Option                                              | Why not                                                               |
| --------------------------------------------------- | --------------------------------------------------------------------- |
| Tint the whole UI strongly (Material style)         | Fights the near black-and-white identity and makes contrast harder    |
| Fixed warm grays under every colour (earlier draft) | Clashes with cool workspace colours                                   |
| Free colour picker (any lightness)                  | Users can make unreadable themes                                      |
| Store a full palette per workspace                  | More data to migrate whenever the formula improves                    |
| Derive everything in CSS from the hue               | CSS cannot cap chroma per hue, so some hues would shift               |
| Adopt MUI or another library                        | React-based or a look we would fight; we take the rules, not the code |

## Open questions

Product questions are in [Decisions](../product/journeys/decisions.md). Left for later: a second typeface for the landing page (P7).

## The open axes of card #167

| Axis      | Answer                                                              |
| --------- | ------------------------------------------------------------------- |
| gray      | neither warm nor cool: a near-neutral tinted by the workspace hue   |
| accent    | the workspace hue, butter by default                                |
| elevation | a line and `shadow-1` on cards; `shadow-2` only for floating things |
| spring    | one, for finishing a card                                           |
| density   | one; card titles, descriptions and chat at 14px                     |

## Decision

Accepted on 2026-12-08, with Phosphor duotone icons and Material 3 as the model for elevation and motion. [ADR-0035](../decisions/0035-generated-workspace-theme.md) supersedes ADR-0016.
