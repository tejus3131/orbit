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
500 and 600 only. Each step is a `-size`/`-lh` pair used as `text-orb-*`.

## Spacing and radius

An 8px grid (`--orb-space-1…6`) and radius aliases (`--orb-radius-*`).
Micro-spacing of 2px or less uses Tailwind's own scale.

## Motion and elevation

Durations `--orb-dur-*`, curves `--orb-ease-*`, shadows `--orb-shadow-*`.
Reduced motion turns all animation and transitions off.

## The contract

Components read tokens; they never hardcode a value. A value that doesn't
exist is added to `src/styles/tokens.css` first, and this page says what it
is for. What a component **reads** is owned by
[`ui-data.md`](../architecture/ui-data.md).
