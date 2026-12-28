# Orbit design system

**Type:** Reference  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-27  
**Last verified:** 2026-12-08  
**Describes:** current  
**Review trigger:** a token, the theme engine or a shared component changes  
**Purpose:** The tokens and shared parts every UI change must read.

Decided in [ADR-0035](../decisions/0035-generated-workspace-theme.md); the
reasoning is in the
[UI foundations RFC](../rfcs/2026-12-ui-redesign-foundations.md). The values
live in `src/styles/tokens.css`, and nowhere else. `src/app.css` maps them
into Tailwind (`bg-orb-bg`, `text-orb-text-2`…). Everything is shown at
`/playground`, in light, dark and any hue.

Screens built before the redesign still use Tailwind's own palette. They
move to these tokens as each one is rebuilt.

## Colour

One hue per workspace, butter (95) by default. CSS tints the neutrals from
`--orb-hue`; `src/lib/accent.ts` generates the accent roles, because only
code can keep a hue inside what a screen can show. No component sees the
hue. The hue is not stored yet.

| Token (`--orb-…`)                          | Use                                          |
| ------------------------------------------ | -------------------------------------------- |
| `bg`, `surface`                            | the page; cards, inputs and popovers         |
| `bg-1`, `bg-2`                             | panes and wells; hover and chips             |
| `sel`                                      | anything selected: a grey                    |
| `line`, `line-2`                           | separators; control borders                  |
| `text`, `text-2`, `text-3`                 | primary, secondary, timestamps               |
| `accent`, `accent-hover`, `accent-pressed` | main buttons, checked controls, badges       |
| `on-accent`                                | text and icons on the accent fill            |
| `accent-strong`                            | focus ring, selection bar and border         |
| `accent-text`                              | small accent labels                          |
| `danger`, `warning`, `success`, `info`     | status text and icons; each also has `-tint` |
| `danger-solid`, `on-solid`                 | a destructive button                         |
| `tag-1` … `tag-8`                          | tag colour, fixed                            |

Rules:

- Selection is `sel` **and** an accent bar, border or check.
- The accent fill is pale: it always carries a label or an icon.
- Links in text are the text colour, underlined.
- Status and tag colours never follow the hue.
- `src/lib/accent.test.tsx` checks the contrast floors at all 360 hues.

## Typography

One family: Inter (variable), with system monospace for code. Weights 400,
500 and 600 only. Sizes are in `rem`; each is a `-size`/`-lh` pair.

| Utility         | Size / line | Use                             |
| --------------- | ----------- | ------------------------------- |
| `text-orb-xs`   | 11 / 16     | badges, counts                  |
| `text-orb-sm`   | 12 / 16     | metadata, timestamps            |
| `text-orb-md`   | 13 / 20     | navigation, buttons, menus      |
| `text-orb-base` | 14 / 22     | card titles, descriptions, chat |
| `text-orb-lg`   | 16 / 24     | pane and section titles         |
| `text-orb-xl`   | 20 / 28     | page titles                     |
| `text-orb-2xl`  | 28 / 36     | landing and empty headlines     |

This dense scale is for the app. Pages that people read from top to bottom
(terms, privacy, the docs, blog posts) use `.prose-page`: 17px text with a
line height of 1.7, in a column of 44rem. Build them with `ContentPage`,
`Facts` and `CodeBlock` from `src/components/public/`. The public pages'
headlines are 36px, and 48 or 60px from the `sm` width.

11px is the smallest text. Only initials inside a 20 or 24px avatar are
smaller, and the avatar also has the full name.

Counts and times use tabular figures. Reading text is at most
`--orb-measure` wide.

## Icons

Phosphor duotone, through `<Icon name="…" />` in `src/components/ui/`:
16px by default, 20px in the rail and headers, 32px for empty states. A
drawing is copied into `icon-paths.ts` when first needed. An icon that
carries meaning alone gets a `label`. Emojis people type stay.

## Spacing and radius

An 8px grid (`--orb-space-1…6`) and radius aliases (`--orb-radius-*`).
Micro-spacing of 2px or less uses Tailwind's own scale.

## Elevation

| Level | Utility        | Used by                            |
| ----- | -------------- | ---------------------------------- |
| 0     | none           | page and panes, separated by lines |
| 1     | `shadow-orb-1` | cards at rest                      |
| 2     | `shadow-orb-2` | menu, popover, toast, dragged card |
| 3     | `shadow-orb-3` | dialog, sheet                      |

Levels 2 and 3 pair with `bg-orb-surface-2` and `-3`: in dark they are
lighter, because shadow barely shows. A docked pane is not floating, so it
gets a line.

## Motion

After Material 3: things arrive gently, leave faster, and grow from where
they were opened. The classes are in `src/styles/motion.css`.

| Class        | For                              | Time        |
| ------------ | -------------------------------- | ----------- |
| `orb-popup`  | menu, popover, tooltip           | 150, 100 ms |
| `orb-dialog` | dialog                           | 300, 200 ms |
| `orb-sheet`  | sheet                            | 300, 200 ms |
| `orb-toast`  | toast arriving                   | 300 ms      |
| `orb-finish` | finishing a card, the one spring | 420 ms      |
| `orb-glow`   | someone else's change, once      | 1.8 s       |

Hovers, the palette and tab switches don't move. No ripple. Reduced motion
turns all animation and transitions off.

## Components

All in `src/components/ui/`, with no data of their own. Build on these
before writing a new one.

| Need                      | Use                                               |
| ------------------------- | ------------------------------------------------- |
| act                       | `Button`, `IconButton`                            |
| enter                     | `Input`, `Textarea`, `Field`, `Select`            |
| choose                    | `Checkbox`, `Radio`, `Switch`, `ColorPicker`      |
| choose a day or a time    | `DatePicker`, `TimePicker`                        |
| show who or what          | `EntityChip`, `Avatar`, `Badge`, `Icon`           |
| float                     | `Menu`, `Popover`, `Tooltip`, `Dialog`, `Sheet`   |
| answer                    | `ToastRegion`                                     |
| switch views              | `Tabs`                                            |
| wait, nothing, or failure | `Spinner`, `Skeleton`, `EmptyState`, `ErrorState` |
| a card or well            | `Surface`                                         |

Interaction states are the same everywhere: hover is `bg-2` (or the accent
hover on fills), pressed one step stronger, keyboard focus a 2px
`accent-strong` outline, selected `sel` plus an accent mark. Targets are at
least 44px on touch screens.

Native elements do the work (`popover`, `<dialog>`, `<select>`). Form
controls carry `data-orb`, which keeps the old global styles in `app.css`
off them.

## The contract

Components read tokens; they never hardcode a value. A value that doesn't
exist is added to `src/styles/tokens.css` first, and this page says what it
is for. What a component **reads** is owned by
[`ui-data.md`](../architecture/ui-data.md).
