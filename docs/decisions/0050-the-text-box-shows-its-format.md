# ADR-0050: The text box shows its format while you type, and still saves Markdown

**Status:** Accepted · **Date:** 2026-12-31 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-31

## Context

Descriptions, comments and chat were written as raw Markdown, with a second view to
see the result and eight buttons that put signs into the text. People who do not know
Markdown could not tell what the buttons did, and a link had to be completed by hand
between brackets.

## Decision

- **One view.** Bold is bold and a list is a list at once. There is no Write and Preview.
- **Markdown stays what is saved.** Agents, search, the offline copies and old texts
  keep working, and nothing had to be converted. Typed Markdown turns into its format.
- **A block nobody changed is saved exactly as it was written.** What the box cannot
  draw, such as a table, stays as its source in a block of its own.
- **Five buttons, the rest in a menu.** A link has a dialog with its text and address,
  the same for a new one and for one that is changed later.
- **ProseMirror** is the editor under it (MIT). It is fetched when a box is first shown.
  Until then the same box takes plain text.

## Alternatives considered

- **Keep our own editable box and add formats to it.** Lists, undo and input methods
  behave differently in every browser, and we would fix them one by one.
- **Store HTML or the editor's own format.** Everything that reads text would have to
  learn it, agents included.
- **A larger ready-made editor.** It brings its own look and far more code.

## Consequences

- Reading and writing Markdown is our code (`src/components/editor/parse.ts`,
  `serialize.ts`), so every new form needs a round-trip test.
- A changed block may be written a little differently than before, for example
  `_soft_` for `*soft*`. It means the same.
