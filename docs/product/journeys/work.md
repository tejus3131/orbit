# Boards, lists, cards

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code)  
**Review trigger:** board, list or card behaviour changes  
**Purpose:** Walk the daily work on a board and what each step should feel like.

Marks: **(new)** needs something Orbit does not have today. Who is told
about each action is in [Intents and feedback](./intents-and-feedback.md).

### W1 · Read a board

**Wants:** where things stand, at a glance. Lists and cards, nothing
else competing. **Filter** by person, tag or priority, with **Mine** as
one click **(new)**. A filter is obvious while on and clears in one
click. Faces of people also looking sit by the name.

### W2 · Create a board

**Wants:** a space for a stream of work. **+ New board** in the left
pane, name only, enter. It opens with three lists. Description and access
come later from `…`. Not allowed to create: the button is absent.

### W3 · Add a card

**Wants:** to note something before forgetting it. "+ Add" at the foot of
a list; type, enter, the box stays open for the next one. `Esc` leaves.
No form.

### W4 · Open and edit a card

**Wants:** to understand it or change it. It opens in the panel; the
board stays put. Title and description are edited where they are, and
save when you leave the field or press `⌘↵`.

| Tab      | Holds                                                             |
| -------- | ----------------------------------------------------------------- |
| Details  | description, list, people, priority, tags, created by             |
| Comments | the conversation, composer at the bottom, unread count on the tab |
| Activity | what changed, who, when, mentions of this card                    |

| If                         | Then                                                            |
| -------------------------- | --------------------------------------------------------------- |
| you click another card     | the panel swaps; typed text is kept                             |
| someone else edits it      | the change appears with their name beside it                    |
| both change the same field | F4                                                              |
| you can only view          | fields are plain text, with one "You can view and comment" line |

### W5 · Move a card

**Wants:** to say it is at a new stage, or matters more. Drag it, or
choose the list inside the card; on a phone, use the list choice. It
lands at once. Others see it glide, labelled with who moved it, which
fades. No toast.

### W6 · Finish a card, bring it back

**Wants:** to say "done, off my board". Never to destroy it: cards are
never deleted. **Finish** in the card (today: "Resolve"). The card
leaves, and "Finished #12 · Undo" shows. Finished cards live under the
board's `…` and in search, each with **Reopen**. Someone with it open
sees "Finished by Asha" and Reopen; the panel does not close on them.

### W7 · Manage lists

**Wants:** the board to match how they work. Add at the right end,
rename in place, `…` to delete. A list with open cards can't be deleted:
say "Move or finish 3 cards first" before they try. Reordering lists is
**(new)**.

### W8 · Manage a board

**Wants:** to rename, share or close it. All under the board's `…`.

| Action                | Notes                                                                  |
| --------------------- | ---------------------------------------------------------------------- |
| Rename, describe      | in place                                                               |
| Share                 | people and teams, **can edit** or **can view**                         |
| Let editors share too | owners and admins only                                                 |
| Retire                | only with no open cards; read only afterwards, revivable, nothing lost |
| Revive                | workspace settings                                                     |

### W9 · Collapse a list **(new)**

**Wants:** to stop seeing a stage they don't care about, without losing
it. Collapse from the list header or its `…`.

| Moment                 | Then                                              |
| ---------------------- | ------------------------------------------------- |
| collapsed              | a narrow strip: name, count, unread dot; no cards |
| dropping a card on it  | the card moves in, the count goes up              |
| `+` on the strip       | add a card without expanding                      |
| someone else adds one  | the count moves                                   |
| the open card is in it | the strip keeps the accent border                 |
| expand                 | the list returns as it was                        |

The choice is yours alone, remembered per workspace. Others see nothing.

### N1 · Back to where you were **(new)**

**Wants:** to follow something elsewhere and return to exactly what they
were doing. Back restores board, card, tab, filter and scroll. The rules
are in [Where things live](./screens.md#back-returns-to-where-you-were-new).
