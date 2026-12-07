# RFC: UI redesign foundations — theme engine, tokens, frame, and interaction rules

**Type:** Plan · **Status:** Draft · **Card:** #165 · **Author:** Claude, with Tejus Gupta · **Date:** 2026-12-08
**Owner:** Tejus Gupta <hello@tejusgupta.dev> · **Created:** 2026-12-08 · **Last verified:** 2026-12-08
**Describes:** target (the proposal; "Current state" is current)
**Review trigger:** a token, the theme engine, the frame, or an interaction rule changes
**Purpose:** The base every redesigned screen is built on, agreed before any screen is built.

> **On hold behind the journeys (2026-12-08).** The first visual and layout
> directions were not accepted. [User journeys](../product/journeys/README.md)
> are agreed first; where this proposal disagrees with them (the frame,
> notifications, search, feedback), the journeys win and this gets rewritten.

## Summary

- **Look:** near black and white, with one soft accent colour. Butter yellow `#F4D249` is the default.
- **Theme:** each workspace has a default colour; each member can override it for themselves. The whole UI is generated from that one colour, in light and dark.
- **Frame:** three panes (left, middle, right). On a phone: a side rail, the middle screen, and a right pane that takes the screen.
- **Feel:** instant, quiet, predictable. Motion and sound are rare and mean something.
- **Speed:** the redesign adds no request to opening anything already seen, and no realtime connection.
- This replaces the visual decisions of ADR-0016. When accepted it becomes a new ADR.

## Motivation

- Navigation is inconsistent and admin pages are hard to find (#166).
- Four shared primitives exist and no production screen uses them; most views hardcode Tailwind palette classes (`docs/architecture/layers/l5-views.md`, audit A-55).
- Secondary text fails WCAG AA contrast on every swept page (`docs/standards/accessibility.md`).
- ADR-0016 left gray, accent, elevation, spring and density undecided, and has no per-workspace colour.

## Goals and non-goals

**Goals:** tokens, theme engine, surfaces and layers, interaction states, motion, sound, typography, spacing, sizing, components, frame, feedback rules, UI code layers, performance rules.

**Non-goals:** the design of each screen (next step, as prototypes), the search query model (#175 and the reminder card #327 disagree), brand assets and landing content (P7), new product features.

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

| Source                                                                                                                                                                                                                                                                                                              | Take                                                                                                          | Leave                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| [MUI Paper](https://mui.com/material-ui/react-paper/), [dark mode](https://mui.com/material-ui/customization/dark-mode/)                                                                                                                                                                                            | Higher surfaces get lighter in dark mode; outlined (flat) is a first-class choice                             | 25 elevation steps                              |
| [MUI z-index](https://mui.com/material-ui/customization/z-index/)                                                                                                                                                                                                                                                   | One central layer list, changed together                                                                      | Its numbers                                     |
| [MUI Snackbar](https://mui.com/material-ui/react-snackbar/)                                                                                                                                                                                                                                                         | One at a time, `Esc` dismisses, never for critical information                                                | Stacking                                        |
| [Material 3 state layers](https://github.com/material-components/material-web/blob/main/tokens/versions/v0_192/_md-sys-state.scss)                                                                                                                                                                                  | A fixed ladder: hover, pressed, dragged get progressively stronger                                            | Opacity overlays and ripple                     |
| [Material colour roles](https://github.com/material-components/material-components-android/blob/master/docs/theming/Color.md)                                                                                                                                                                                       | Components use roles; every fill has a paired "on" colour; contrast comes from lightness                      | Tinted surfaces, secondary and tertiary accents |
| [Radix Colors](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale)                                                                                                                                                                                                                    | Each step has one job; yellow and mint take dark text                                                         | 12 steps per hue                                |
| [Linear](https://linear.app/now/how-we-redesigned-the-linear-ui)                                                                                                                                                                                                                                                    | Generate a theme from very few inputs, in a perceptual colour space; keep chrome neutral                      | A contrast input (later, if asked)              |
| [Atlassian elevation](https://atlassian.design/foundations/elevation)                                                                                                                                                                                                                                               | Four surfaces: sunken, default, raised, overlay; surface and shadow always paired                             | Nine-level z-index                              |
| [Carbon motion](https://carbondesignsystem.com/elements/motion/overview/)                                                                                                                                                                                                                                           | "Productive" motion by default, "expressive" only for key moments                                             | Six durations                                   |
| [Primer](https://primer.style/product/getting-started/foundations/color-usage/)                                                                                                                                                                                                                                     | Raw values are never used in components                                                                       | Component-level tokens by default               |
| [Vercel guidelines](https://vercel.com/design/guidelines)                                                                                                                                                                                                                                                           | Animate transform and opacity only; delay spinners; concentric radius; undo or roll back optimistic writes    | —                                               |
| [NN/g response times](https://www.nngroup.com/articles/response-times-3-important-limits/), [skeletons](https://www.nngroup.com/articles/skeleton-screens/), [errors](https://www.nngroup.com/articles/error-message-guidelines/), [toasts](https://www.nngroup.com/articles/indicators-validations-notifications/) | 0.1s feels direct; nothing under 1s needs a loader; errors stay next to their source, never in a fading toast | —                                               |
| [Apple HIG feedback](https://developer.apple.com/design/human-interface-guidelines/feedback), [audio](https://developer.apple.com/design/human-interface-guidelines/playing-audio)                                                                                                                                  | Several channels for feedback; confirm only significant things                                                | —                                               |
| [WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/)                                                                                                                                                                                                                                                            | 4.5:1 text, 3:1 controls, 24px targets, a non-drag way to move things                                         | —                                               |
| [Android window classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes)                                                                                                                                                                                                 | Breakpoints at 600, 840, 1200                                                                                 | —                                               |

Material's own elevation and sound pages did not load, so nothing here rests on them. Earlier evidence in `docs/product/design-findings.md` (Linear, Notion, drag behaviour) still applies.

## Proposal

### 1. Theme engine

**Input:** one hue (0–359). Nothing else.

**Output:** the accent roles. Neutrals and status colours never change with the theme.

| Role                             | Job                                       | Light              | Dark   |
| -------------------------------- | ----------------------------------------- | ------------------ | ------ |
| `accent`                         | Primary button, checked control, progress | soft fill          | same   |
| `accent-hover`, `accent-pressed` | Its states                                | 0.035, 0.07 darker | same   |
| `on-accent`                      | Text and icons on the fill                | near black         | same   |
| `accent-tint`                    | Selected row, active nav, entity chip     | L 0.955            | L 0.30 |
| `accent-strong`                  | Focus ring, selection bar, control edge   | L 0.60             | L 0.80 |
| `accent-text`                    | Small accent labels                       | L 0.48             | L 0.85 |

**Generation:** the fill takes the lightest lightness between 0.885 and 0.80 that can hold chroma 0.14; if none can, it takes 0.80 and the most chroma the screen can show. All other chroma values are capped to what the screen can show, so hues never shift by clipping.

**Checked:** across all 360 hues, the lowest results were `on-accent` on any state of the fill 6.99:1, `accent-text` on any light surface 5.42:1, and `accent-strong` against the pane, card and hover surfaces 3.24:1. All pass. This check becomes a unit test.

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

#### Data model

| Column                                              | Meaning                                                                |
| --------------------------------------------------- | ---------------------------------------------------------------------- |
| `workspaces.accent_hue` (new), not null, default 95 | The workspace default. Only the owner changes it.                      |
| `workspace_members.accent_hue` (new), nullable      | My override. `null` means follow the default, including later changes. |

- Both are written through per-op database functions (ADR-0005). A member can change only their own override and never their role.
- Leaving a workspace deletes the membership row, so a rejoin starts from the default.
- Both tables are already on the workspace's live feed, so no new channel is needed. The feed sends a fixed column list (`supabase/migrations/0132_rt_v2_workspace_triggers.sql`), so a new migration and the client fold must add both columns. The canonical test proves it.
- Offline, the picker is disabled with a reason (ADR-0026).

#### Applying it

- A pure function turns a hue into custom properties. Server and browser share it. Components never see the hue.
- Light and dark both are emitted, so switching mode stays pure CSS.
- The theme follows the workspace of **what you are looking at**, not only the one selected in the switcher.
- First paint: a device cookie holds the last applied colour and the pre-paint script applies it; the server render of a workspace or board page overrides it from the data. A deep link into another workspace must not flash; the prototype proves this.
- Outside a workspace (landing, sign-in, profile) the theme is Butter.

### 2. Neutrals and status colours

| Role              | Light     | Dark      | Used for                                 |
| ----------------- | --------- | --------- | ---------------------------------------- |
| `surface-sunken`  | `#F7F6F3` | `#080706` | Left pane, rail, board column wells      |
| `surface-base`    | `#FFFFFF` | `#0F0E0C` | Middle and right panes                   |
| `surface-raised`  | `#FFFFFF` | `#181715` | Cards                                    |
| `surface-overlay` | `#FFFFFF` | `#21201E` | Menus, dialogs, toasts, dragged card     |
| `surface-hover`   | `#F1F0ED` | `#262523` | Hover                                    |
| `surface-pressed` | `#E9E8E5` | `#2F2E2C` | Pressed                                  |
| `line`            | `#E4E3E0` | `#2C2B29` | Separators (decorative)                  |
| `line-strong`     | `#85837F` | `#7C7A76` | Control edges (3:1 or more)              |
| `text`            | `#1A1814` | `#F0EEEB` | Primary                                  |
| `text-2`          | `#575550` | `#B6B4B0` | Secondary                                |
| `text-3`          | `#686661` | `#9D9B97` | Timestamps, placeholders (4.5:1 or more) |

The grays carry a very faint warmth. Status colours are fixed: danger (hue 25), warning (70), success (150), info (250), each with a text, tint and solid form. Priority and the eight tag hues are fixed too.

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

Borders and surface tone make hierarchy; shadow only means "this floats".

| Level | Surface      | Shadow     | Used by                                    |
| ----- | ------------ | ---------- | ------------------------------------------ |
| 0     | sunken, base | none       | Panes (separated by a line)                |
| 1     | raised       | `shadow-1` | Cards at rest                              |
| 2     | overlay      | `shadow-2` | Menu, popover, dialog, toast, dragged card |

Each shadow has two layers (a tight edge and a soft spread). In dark mode the surface gets lighter and keeps a 1px line, because shadow barely shows. A docked right pane is not floating, so it gets a line, not a shadow.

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
| Selected / current           | `accent-tint` **and** a bar, check or weight change        |
| Disabled                     | Muted, and says why on hover or tap when it is not obvious |
| Pending (not yet confirmed)  | A small sync mark; the item stays usable                   |
| Failed                       | Danger line and icon on the item, with Retry and Discard   |
| Dragging                     | Level 2, follows the pointer exactly                       |
| Drop target                  | The gap opens where it will land                           |

Entities in text (person, team, card, board, list, tag, priority) use one chip component everywhere (#264).

### 7. Motion

| Token         | Value                         | Use                             |
| ------------- | ----------------------------- | ------------------------------- |
| `dur-fast`    | 100ms                         | Press, toggle, checkbox         |
| `dur-base`    | 200ms                         | Exits, displacement, popover in |
| `dur-slow`    | 300ms                         | Pane and dialog entry           |
| `ease-out`    | `cubic-bezier(.16,1,.3,1)`    | Entering                        |
| `ease-panel`  | `cubic-bezier(.32,.72,0,1)`   | Panes and sheets                |
| `ease-move`   | `cubic-bezier(.2,0,0,1)`      | Cards making room               |
| `ease-spring` | `cubic-bezier(.45,1.45,.8,1)` | Completion only                 |

| Moment                                                   | Motion                                                            |
| -------------------------------------------------------- | ----------------------------------------------------------------- |
| Hover, tab switch, menu open, typing, `⌘K`, board switch | None                                                              |
| Right pane opens / closes                                | Slide and fade 300 / 200ms; the middle resizes once, not animated |
| Clicking another card with the pane open                 | None; content swaps                                               |
| Dialog                                                   | Fade and 4px rise, 200ms                                          |
| Toast                                                    | Fade and slide, 200ms                                             |
| Drag                                                     | Neighbours move 200ms; drop settles 330–550ms by distance         |
| Someone else moves a card                                | The card glides to its new place                                  |
| Card resolved                                            | One small spring pulse                                            |

Animate only `transform` and `opacity`. Motion never blocks the next input. `prefers-reduced-motion` turns it all off, as today.

### 8. Sound

| Sound   | When                            |
| ------- | ------------------------------- |
| Resolve | You resolve a card              |
| Mention | A mention or assignment arrives |
| Send    | Your chat message is sent       |
| Refused | An action you took is rejected  |

- Under 300ms, quiet, synthesised with Web Audio (no files to download).
- **Off by default**, with one switch in the left pane's profile menu and per-sound choices in settings.
- Silent under Do Not Disturb. Only one tab plays.
- Browsers block audio until the first click or tap, so sound starts after that.
- Never the only signal. No sound for hover, navigation, drag or other people's ordinary edits.

### 9. The frame

| Width     | Left                             | Middle         | Right           |
| --------- | -------------------------------- | -------------- | --------------- |
| 1200+     | Open, `[` collapses to rail      | Flexible       | Docked beside   |
| 840–1199  | Rail when the right pane is open | Flexible       | Docked beside   |
| 600–839   | Rail; expands over               | Full           | Over the middle |
| Under 600 | Rail; expands over               | Default screen | Full screen     |

**What lives where**

- **Left:** workspace switcher, search (`⌘K`), notifications, home, boards, tags, people, settings, profile, connection status.
- **Middle:** the page, with its own header holding that page's actions (board filters, board chat button).
- **Right:** a card, board chat, or a detail view. One thing at a time.

**Rules**

1. Middle and right never cover the left pane (except the full-screen right pane on a phone).
2. The right pane does not block the middle: scroll, click and drag keep working. No scrim when docked.
3. It stays open when you change boards. Switching workspace closes it.
4. Clicking another card swaps its content.
5. What is open lives in the URL (`?card=`, `?panel=chat`). Left collapsed and pane widths are per device.
6. **Close:** `×`, `Esc` and phone back do the same thing. If it was opened inside the app, go back; if it came from a link, go to the parent.
7. **`Esc` order:** menu, then dialog, then the focused field, then the right pane, then the expanded left pane.
8. Focus moves into a pane opened by keyboard and returns to the opener on close.
9. Landing and sign-in have no panes.

### 10. Feedback and UX rules

| Situation                                                          | Response                                                          |
| ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Your change                                                        | Shows at once. No spinner, no success toast                       |
| Still sending after 1s                                             | Pending mark on the item                                          |
| Failed                                                             | On the item, plus the failures tray; stays until you act          |
| Reversible but easy to do by mistake (resolve, move, unassign)     | "Done · Undo" toast, 8s                                           |
| Destroys data or access (delete board or workspace, remove member) | Dialog that says what is lost; type the name for the biggest ones |
| Something happened elsewhere                                       | Inbox badge; a toast only for mentions and assignments            |
| Whole app state (offline, update ready)                            | Slim banner or left-pane chip                                     |

- **Loading:** warm opens show content, never a loader. A first-ever open shows a skeleton after 200ms, kept at least 300ms.
- **Empty:** every list says what it is for and offers one action. Empty, no match, error, offline and "cut off" look different.
- **Errors:** plain words, what happened, what to do. Keep what the user typed. Catalogue: `docs/standards/errors.md`.
- **Offline:** read only; every blocked action says so before you start.
- **Toasts:** one at a time, bottom of the middle pane, dismissible, never for an error that needs action.
- **Autosave:** with a quiet "Saved"; no Save buttons in the card pane.
- **Keyboard:** `⌘K` palette, `/` search, `c` new card, `[` left pane, `Esc` close, `?` help. Single-letter keys are off inside text fields.
- **Drag:** always has a "Move to…" alternative.

### 11. Components

| Group      | Components                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Base       | Button, icon button, input, textarea, checkbox, switch, radio, select, slider (hue), avatar, badge, chip, tooltip, spinner, skeleton |
| Overlay    | Menu, popover, dialog, sheet, toast, command palette                                                                                 |
| Navigation | Frame, pane, pane header, nav item, tabs, breadcrumb                                                                                 |
| Product    | Entity chip, card face, column, composer, comment, activity line, empty state, filter bar, colour picker                             |

Each ships with: all states, light and dark, at least three hues, keyboard map, a playground page and a test. One icon set (#169); check its Solid 2 support before choosing. Behaviour is built on native elements first; adopt a headless library only if it works with Solid 2.

### 12. UI code layers

Each layer imports only from the ones above it.

| Layer              | Holds                                                 | Home                         |
| ------------------ | ----------------------------------------------------- | ---------------------------- |
| Tokens             | Custom properties                                     | `src/styles/tokens.css`      |
| Theme engine       | Hue to properties; pure                               | `src/lib/accent` (new)       |
| Primitives         | Base and overlay components; no data                  | `src/components/ui/`         |
| Frame              | Panes, overlay rules, shortcuts, toasts               | `src/components/frame` (new) |
| Product components | Read the store by id (`docs/architecture/ui-data.md`) | `src/components/`            |
| Routes             | Wiring only                                           | `src/routes/`                |

A lint check blocks raw palette classes and wrong-direction imports, first as warnings.

### 13. Keeping it fast

- **The frame never remounts.** Left and right panes sit above the router outlet, so changing boards redraws only the middle.
- **Views read the store by id** and write through the op registries. No new fetch paths.
- **The right pane gets its own data.** A card from board A can stay open while board B is shown, so the pane cannot depend on the middle's board engine as the card drawer does today. It needs a board-scoped source shared by reference count on the existing socket. **This is the largest engineering item and comes first.**
- **Warm opens come from the cache** (performance rules 1 and 6); hovering a card or board warms it.
- **Theme changes are CSS only:** no re-render, no refetch.
- **Budgets:** interaction to next paint under 200ms at p75 (aim 100ms); warm pane open under 100ms; current bundle budgets (`scripts/check-bundle.mjs`) still hold; command palette, colour picker and settings load lazily; long lists stay windowed.
- Each new open path gets a perf mark.

## Security and isolation

- The hue is a bounded integer, never a string of CSS.
- Colour writes go through row-level security and per-op functions; no policy gets wider.
- The pre-paint script stays a constant that the CSP hashes; it reads only numbers from the cookie and validates them.

## Accessibility

WCAG 2.2 AA is the target. Automated: the contrast test over all hues, and the existing axe gate run in light and dark with at least Butter and one cool hue. The `color-contrast` allow-list entry should be removed as screens move.

## Migration and rollout

1. Prototype the whole journey with static data in the playground: landing, sign-in, empty dashboard, dashboard, board, card, tags, profile.
2. You review it; this RFC changes until it feels right, then becomes an ADR and `docs/standards/design-system.md` is rewritten.
3. Build: theme engine and tokens, primitives, right-pane data source, frame.
4. Move surfaces one at a time behind a release flag (ADR-0017, #183). The old UI is the fallback until parity, then deleted.

Old and new token names live side by side during the move. Database columns are additive, so rollback is turning the flag off.

## Alternatives considered

| Option                                                   | Why not                                                               |
| -------------------------------------------------------- | --------------------------------------------------------------------- |
| Tint the whole UI with the theme colour (Material style) | Fights the black-and-white identity and makes contrast harder         |
| Free colour picker (any lightness)                       | Users can make unreadable themes                                      |
| Store a full palette per workspace                       | More data to migrate whenever the formula improves                    |
| Derive everything in CSS from the hue                    | CSS cannot cap chroma per hue, so some hues would shift               |
| Adopt MUI or another library                             | React-based or a look we would fight; we take the rules, not the code |

## Open questions

1. Faintly warm grays (proposed) or pure neutral black and white?
2. Sounds off by default (proposed) or on?
3. Should admins also change the workspace default colour, or only the owner (proposed)?
4. A second typeface for the landing page, for identity?
5. Is closing the right pane on workspace switch right?

## Decision

Pending. When accepted, it becomes a new ADR that supersedes ADR-0016.
