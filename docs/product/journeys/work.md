# Boards, lists, cards

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** board, list or card behaviour changes  
**Purpose:** Walk the daily work on a board and what each step gives back.

Marks: **(new)** needs something Orbit does not have today. Who is told about each action is in
[Intents and feedback](./intents-and-feedback.md).

## Boards

### W1 · Read a board

**Wants:** where things stand, at a glance. **From:** Home, left pane,
`⌘K`, a link. Lists and cards, nothing competing. Faces of people looking
sit by the name (today). The board opens at the scroll you left.

| If                | Then                                            |
| ----------------- | ----------------------------------------------- |
| you can only view | one line saying so; no dead controls            |
| empty board       | the cursor in a first card                      |
| a very long list  | draws what is on screen (today)                 |
| retired           | read only, with who and when, Revive if allowed |

### W2 · Create a board

**Wants:** a space for a stream of work. **+ New board**, name, `↵`; focus
is already in the field (today it isn't, #334). Pick a template or blank.
A team admin chooses the team. Not allowed to create: no button.

### W3 · Find cards on a board (filter)

**Wants:** only what matters now. **Filter** by person, tag, priority,
due; **Mine** in one click **(new)**. Active filters show as removable
chips with **Clear**. The filter is in the address, so it survives back,
refresh and sharing. Lists keep their places; counts show "3 of 12".

### W4 · Add a card

**Wants:** to note it before forgetting. `C` or **Add card**; type a title,
`↵`. The rest of the card (list, priority, people, tags, links, description)
is on the same form for when it matters. `Esc` leaves; unfinished text is
kept.

### W5 · Open and edit a card

**Wants:** to understand or change it. It opens beside the board. Title and
description are edited where they are and save on leaving or `⌘↵`, with a
quiet "Saved".

| Tab      | Holds                                                             |
| -------- | ----------------------------------------------------------------- |
| Details  | description, list, people, priority, tags, created by             |
| Comments | the conversation, composer at the bottom, unread count on the tab |
| Activity | every change, who, when, and mentions of this card                |

| If                         | Then                                         |
| -------------------------- | -------------------------------------------- |
| you click another card     | the panel swaps; typed text is kept          |
| someone else edits it      | the change appears with their name beside it |
| both change the same field | F4                                           |
| a description change       | Activity shows it with a diff (today)        |
| the limit is reached       | a counter before the end; never cut silently |
| you can only view          | plain text, and "You can view and comment"   |

### W6 · Move or reorder a card

**Wants:** to say it moved on, or matters more.

| Way                        | Notes                                                           |
| -------------------------- | --------------------------------------------------------------- |
| drag with a mouse          | today's behaviour stays: others see who is dragging and the gap |
| drag by touch **(new)**    | hold to lift, edges auto-scroll, a light vibration (#177)       |
| `M`, or the list in a card | pick the list; the required non-drag way                        |
| onto a collapsed list      | it goes in; the count moves                                     |

It lands at once. Others see it glide, labelled briefly. No toast. Dropped
on nothing, it returns.

### W7 · Assign

**Wants:** to say whose it is. `A` or the people field; people and teams
(#203); `I` for me. If they can't see the board, say so **before**
assigning (T4); today they are assigned and told about a card they can't
open. Unassigning tells them **(new)**.

### W8 · Priority and tags

**Wants:** to sort and group. `P`, `T`. Typing a new tag creates it for the
workspace. Tag colours are assigned automatically.

### W9 · Finish a card, bring it back

**Wants:** "done, off my board", never destroyed. The tick on the card, `E`,
or **Finish** (today: "Resolve"). "Finished #12 · Undo" shows. Finished
cards are under the board's `…` and in search, each opening the card
(today the row does nothing, #333) with **Reopen**. Someone with it open
sees who finished it; the panel stays.

## Lists

### W10 · Shape the lists

**Wants:** the board to match how they work. Add at the right end, rename
and describe in place (describing is agent-only today), drag to reorder
**(new)**. Delete is offered only for a list with no open cards; otherwise
"Move or finish 3 cards first", with a button to do it.

### W11 · Collapse a list **(new)**

**Wants:** to stop seeing a stage without losing it. A narrow strip: name,
count, unread dot. Drop onto it, or `+` to add. The open card inside it
keeps the accent border. Yours alone, per workspace, on all your devices.

## Managing a board

### W12 · Share a board

**Wants:** the right people in. `…` → **Share**: people and teams, **can
edit** or **can view**, and why each has access (role, team, creator,
direct). Owners and admins choose whether editors may share. Removing
access asks once; their open screen turns to F5.

### W13 · Rename, describe, retire, revive

All under `…`. Retire needs no open cards; the screen lists them with
buttons. Afterwards read only, revivable from workspace settings, nothing
lost. Links still open it.

### W14 · Work together live

**Wants:** not to step on each other. Faces of who is here; the card
someone is dragging; a name beside a field they just changed; "typing…" in
chat **(new)**. No cursors flying across the board.
