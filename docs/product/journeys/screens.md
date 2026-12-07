# Where things live

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code)  
**Review trigger:** a screen, panel or navigation entry changes  
**Purpose:** Fix one home for everything and say what each screen holds, so no later design moves things around.

Marks: **(new)** needs something Orbit does not have today.

## The frame (signed in)

```
┌ left ──────────┬ top bar: ← → Board · Filter · Chat · Search · Bell ───┐
│ Workspace      ├ middle ─────────────────────────┬ right panel ────────┤
│ Boards         │ the board, or one page          │ one thing at a time │
│ + New board    │                                 │ card · chat ·       │
│ People · Tags  │                                 │ notifications ·     │
│ You            │                                 │ search              │
└────────────────┴─────────────────────────────────┴─────────────────────┘
```

| Thing                                         | Its one home                            | Shortcut           |
| --------------------------------------------- | --------------------------------------- | ------------------ |
| Switch workspace, workspace settings          | workspace name, top left                |                    |
| Boards, new board                             | left pane                               | `[` hides the pane |
| People and teams, tags                        | left pane                               |                    |
| You: profile, status, theme, agents, sign out | bottom of the left pane                 |                    |
| Search                                        | top right, opens in the panel **(new)** | `⌘K` / `Ctrl K`    |
| Back and forward through where you were       | top bar, left **(new)**                 | `⌘[` `⌘]`          |
| What happened                                 | bell, top right, opens in the panel     |                    |
| Something didn't save, you're offline         | top bar, only while true                |                    |

The left pane runs the full height with the workspace name at its top.

Today: the top bar holds the logo, workspace switcher, failed-writes
tray, bell and your menu. Boards are a separate page at `/`, search is a
separate page at `/search`, and there is no shortcut for either.

## The right panel

1. It holds **one** thing.
2. A **card** or a **chat** is a place you stay in. **Notifications** and
   **search** are glances: closing one brings back what you had.
3. The panel header says where back goes ("← #12 · Roadmap").
4. It stays open when you change boards. A card from another board names
   its board.
5. It sits beside the board and does not dim or block it. Today it covers
   the board with a backdrop.
6. `Esc` closes the top-most thing: a menu, then an edit, then the panel.
7. Text you typed is still there when you return.

## Back returns to where you were **(new)**

Back means the last **state** of the app, not the last page: board, open
card, its tab, filter and scroll position.

- Card A on board 1, then card B on board 2 from a notification: back
  gives board 1 with card A on the same tab.
- The top bar arrows, `⌘[` / `⌘]` and the phone or browser back gesture
  all do this. The gesture leaves Orbit only when there is nothing left to
  go back to.
- Notifications and search are glances: they never become a step. Closing
  a panel does not add one either.
- Changing a tab or filter updates the current step instead of adding one.
- Collapsing a list is a preference, not a step.
- A step whose card or board you can no longer see says so.

## Colour **(new)**

Each workspace has one colour, butter yellow by default. The owner sets
the workspace default; each member may pick their own. Building it changes the frozen
tokens of [ADR-0016](../../decisions/0016-frozen-design-token-layer.md),
so it needs a new decision record.

- Backgrounds and panels are almost pure white (light) or black (dark),
  with only a faint trace of the colour. Dark gets the lightest touch.
- Selected things (open card, current board, name chips) are a slightly
  different gray, not a block of colour.
- The bright accent appears only where it means something: the selection
  bar or border, main buttons and notification badges.

## What each screen holds

| Screen             | Shows                                                                | Not shown until asked            |
| ------------------ | -------------------------------------------------------------------- | -------------------------------- |
| Board              | name, who is here, Filter, Chat, `…`, lists, cards                   | settings, access, finished cards |
| Card face          | number, title, priority mark, up to three of: people, comments, tags | description, history             |
| Card panel         | number, title, list, Finish, then **Details · Comments · Activity**  | empty fields (one "+ add" line)  |
| Chat panel         | messages, composer, how loud                                         | member list                      |
| People             | members and roles, pending invites, teams, Invite                    | danger actions                   |
| Tags               | tags with card counts; one tag shows its cards and mentions          |                                  |
| You                | name, photo, status, theme, notifications, passkeys, agents          | export, delete account           |
| Workspace settings | name, colour, who creates boards, allowed email domains              | delete workspace                 |

Today the card panel has two tabs, **Chat** and **Settings**: the title is
only editable under Settings.

## Where a link lands

The same card opens on a different part depending on why you came.

| You came from                       | Opens        | Highlights       |
| ----------------------------------- | ------------ | ---------------- |
| Clicking a card on the board        | Details      |                  |
| Clicking its unread-comments mark   | Comments     | first unread     |
| A card reference in text or chat    | Details      |                  |
| "Assigned you"                      | Details      | the people field |
| "Mentioned you" in a comment        | Comments     | that comment     |
| "Mentioned you" in a description    | Details      | the mention      |
| A new comment on your card          | Comments     | first unread     |
| "Finished" or "reopened"            | Activity     | that line        |
| Search match on title or number     | Details      |                  |
| Search match in a comment **(new)** | Comments     | that comment     |
| A chat mention or chat match        | board + Chat | that message     |

Today notification links open the card or chat, not the exact comment or
message.

## Phone

The middle is what you see. A slim rail at the side opens the left pane
over it. The panel takes the whole screen, and the system Back gesture
returns to the state before it. The top bar keeps Search and the bell.
