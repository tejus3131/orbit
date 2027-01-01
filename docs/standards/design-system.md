# Orbit design system

**Type:** Reference  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-27  
**Last verified:** 2026-12-08  
**Describes:** current  
**Review trigger:** a token or a shared component changes  
**Purpose:** The tokens and shared parts every UI change must read.

Decided in [ADR-0035](../decisions/0035-generated-workspace-theme.md); the
reasoning is in the
[UI foundations RFC](../rfcs/2026-12-ui-redesign-foundations.md). The values
live in `src/styles/tokens.css`, and nowhere else. `src/app.css` maps them
into Tailwind (`bg-orb-bg`, `text-orb-text-2`…). Everything is shown at
`/playground`, in light and dark.

Screens built before the redesign still use Tailwind's own palette. They
move to these tokens as each one is rebuilt.

## Colour

One colour, butter ([ADR-0043](../decisions/0043-one-colour-butter.md)). CSS tints the
neutrals from `--orb-hue`; the accent roles are written out.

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

- Selection is `sel` **and** an accent bar, border or check. `Tabs` need only the bar.
- The accent fill is pale: it always carries a label or an icon.
- Links in text are the text colour, underlined.
- `src/styles/tokens.test.tsx` checks the contrast floors.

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
| `orb-pulse`  | a skeleton, from 200 ms on       | 1.6 s, loop |
| `orb-late`   | a mark for a wait over a second  | 1 s delay   |
| `orb-mark`   | the states of the mark, below    | see there   |

Hovers, the palette and tab switches don't move. No ripple. Reduced motion
turns all animation and transitions off.

## The mark's states

`OrbitMark` is the logo saying what is going on (ADR-0045). Large, it is a page or
a panel that has nothing else to show, one at a time. Small, it is in a toast and in
the top bar.

| State     | Looks like                                   | Used for                               |
| --------- | -------------------------------------------- | -------------------------------------- |
| `loading` | turns, one lap in 1.8 s                      | `PageLoading`, after one second        |
| `saving`  | dull, filling with gold from the bottom up   | allowing an agent                      |
| `success` | still, with a green tick (`--orb-mark-done`) | access allowed                         |
| `issue`   | shakes, comes apart, red "!"                 | the page for a breakdown               |
| `missing` | half of it drifts off, grey "?"              | 404, 410                               |
| `locked`  | knocks once, grey lock                       | 401, 403, a closed country             |
| `waiting` | turns slowly                                 | 429, 503                               |
| `offline` | dull and still                               | the offline page, and `offline.html`   |
| `still`   | the logo                                     | an answer that is neither good nor bad |

Waiting and broken pages use it through `PageMark`, which fetches the drawing
only then, so that no page carries it. Nothing is said by motion alone: words stand beside it, and with reduced motion
each state is its last frame. A list or a card keeps
its `Skeleton`.

Beside words the mark is flat, in the text's colour, and only CSS:

| Write                               | Get                                                 |
| ----------------------------------- | --------------------------------------------------- |
| `<Button busy>`                     | the mark turns in it, and it takes no press         |
| a form with a server action         | the same in its submit button, by itself            |
| `class="orb-wait"`                  | it turns before "Loading…"                          |
| `class="orb-done"`                  | a tick before "Saved"                               |
| `role="alert"` on a `p` or a `span` | the broken mark before the error, by itself         |
| `showToast({ message })`            | a tick; `tone: 'danger'` breaks, `'plain'` has none |

The top bar's mark (`ActivityMark`) covers every server call and page change a
person starts, without anything to write. Only the button that was pressed is
`busy`; the others are `disabled`.

## Components

All in `src/components/ui/`, with no data of their own. Build on these
before writing a new one.

| Need                      | Use                                                 |
| ------------------------- | --------------------------------------------------- |
| act                       | `Button`, `IconButton`                              |
| enter                     | `Input`, `Textarea`, `Field`, `Select`              |
| a fact and its control    | `PropertyList`, `Property`, `Select quiet`          |
| head a part of a page     | `SectionTitle`                                      |
| choose                    | `Checkbox`, `Radio`, `Switch`, a `Menu`'s `checked` |
| pick several, or add one  | `Picker`, with `ChipRemove` in each chip            |
| choose a day or a time    | `DatePicker`, `TimePicker`                          |
| show who or what          | `EntityChip`, `Avatar`, `Badge`, `Icon`             |
| float                     | `Menu`, `Popover`, `Tooltip`, `Dialog`, `Sheet`     |
| ask before it is gone     | `askFirst` (draws `ConfirmDialog`), nothing else    |
| answer                    | `ToastRegion`                                       |
| switch views              | `Tabs`                                              |
| wait, nothing, or failure | `Spinner`, `Skeleton`, `EmptyState`, `ErrorState`   |
| a whole page waiting      | `PageLoading`, `OrbitMark`                          |
| a card or well            | `Surface`                                           |

Interaction states are the same everywhere: hover is `bg-2` (or the accent
hover on fills), pressed one step stronger, keyboard focus a 2px
`accent-strong` outline, selected `sel` plus an accent mark. Targets are at
least 44px on touch screens.

Native elements do the work (`popover`, `<dialog>`, `<select>`). Form
controls carry `data-orb`, which keeps the old global styles in `app.css`
off them.

## One look

What makes a screen look like Orbit, whoever builds it:

- **Few boxes.** A page is headings, rows and space. A box (`Surface`) holds a list
  or a form, never another box, and never a single line.
- **Facts line up.** Label left in `text-2`, value right, every control as high as the
  next (`Property`). A control you mostly read is quiet until the pointer is on it.
- **One size per role.** Page title `text-orb-xl`, part title `SectionTitle`, text
  `text-orb-base`, rows and controls `text-orb-md`, details `text-orb-sm`. Sentence
  case, never capitals.
- **Nothing there yet** is one short line or one button ("Add a description"), never a
  dashed frame with instructions.
- **One main button** in a view. The others are `secondary` or `ghost`; what you rarely
  need goes into a `Menu`.
- **Actions of a row** appear when the pointer or the focus is on it, and always on
  touch screens. They never move what is beside them.
- **People, teams, tags, cards and boards** look the same in every list, sentence and
  menu, and open the same hover card.
- **Only tokens.** No `neutral-*`, no `text-xs`, no `rounded-lg`, no hex.

## The contract

Components read tokens; they never hardcode a value. A value that doesn't
exist is added to `src/styles/tokens.css` first, and this page says what it
is for. What a component **reads** is owned by
[`ui-data.md`](../architecture/ui-data.md).
