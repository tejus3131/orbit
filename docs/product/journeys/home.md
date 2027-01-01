# Home

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** the Home page, feed items or their sources change  
**Purpose:** Design the first screen after signing in: what is waiting on you, your work, and what happened.

There are two first screens, and each answers one question
([ADR-0036](../../decisions/0036-navigation-and-app-frame.md)).

| Address  | Answers                  | Holds                                              |
| -------- | ------------------------ | -------------------------------------------------- |
| `/home`  | what needs me, anywhere? | Workspaces, Needs you, Your cards, messages, blog  |
| `/w/:ws` | what is happening here?  | the workspace's boards and its activity (the feed) |

**Wants:** "Does anything need me? Where was I? What changed?" without
reading walls of text.

## Layout, top to bottom

On `/home`, across all workspaces:

| Block             | Shows                                                           | You can                    |
| ----------------- | --------------------------------------------------------------- | -------------------------- |
| **Workspaces**    | a card each: name, boards, a dot for news; a card for a new one | open; start one            |
| **Needs you**     | cards that wait for you, then unread bell items, five of each   | answer, reply, clear, open |
| **Your cards**    | open cards assigned to you (later, to your teams), urgent first | finish, move, open         |
| **Messages**      | direct messages of every workspace, with what is unread         | open; write a new one      |
| **Recent boards** | boards you used lately, each with what changed since you looked | open; pin a board          |
| **From the blog** | the three newest posts                                          | read                       |

On `/w/:ws`: the boards, then **Around you**, a feed of what happened on
things you can see.

On a wide window Needs you and Your cards take two thirds, Messages and Recent
boards the third beside them, under the cards of the workspaces. The links to
the public pages stand at the bottom of the window, or of the page where it is
longer.

Each block hides itself when empty, except Needs you, which says "You're
caught up", and Messages.

## Needs you is the bell

The bell's items have the same read state here. Reading one here reads it
there. Nothing else on Home ever notifies you.

Cards that wait for you (`my_waiting_cards`, `0161`) stand first: open cards an
agent marked, that you are on or your own agent asked about, on any board.
They stay until answered, read or not, and are answered in place.

## Around you

Cards, not log lines. Each has a face, one sentence, a small preview of
the thing, and one action.

| Item                           | Preview                                   | Action          |
| ------------------------------ | ----------------------------------------- | --------------- |
| comment or chat                | the last two messages                     | Reply           |
| card finished                  | the card face, ticked                     | Reopen, Open    |
| cards moved                    | "4 cards to Review" with the titles       | Open board      |
| card created                   | card faces, grouped                       | Open            |
| agent work                     | "Your agent changed 3 cards", each listed | Review          |
| someone joined, a team changed | faces                                     | Say hello, Open |
| board created or retired       | the board                                 | Open            |
| sprint progress (later)        | a bar and what is blocked                 | Open sprint     |

**Rules**

- Group by thing and by a short time window; never one line per edit.
- Leave out your own actions, **except** what your agents did: you did not
  see those happen.
- Newest first with day dividers, and a "You were last here" line.
- Filter: **Everything · My boards · People · Agents**.
- Infinite scroll back through history; back returns to the same spot.

## Moments

| Moment                  | Home shows                                                      |
| ----------------------- | --------------------------------------------------------------- |
| brand new workspace     | three steps: add a card, invite someone, connect an agent       |
| just joined             | who invited you, the boards you can see, anything already yours |
| nothing shared with you | "Ask for access", with who to ask                               |
| quiet day               | "Nothing new since yesterday", and your cards                   |
| offline                 | the saved Home, marked with its time                            |
| one part fails          | that block says so with Retry; the rest works                   |
| something arrives       | it slides in only if you are at the top, otherwise "3 new ↑"    |

**Today** (#165): "Around you" groups by thing and two hours, with day
dividers, the "You were last here" line (kept on the device), an
Everything · People · Agents filter that stays on top, and older pages that
come by themselves as you scroll. Not yet: previews,
inline actions, "My boards", and live arrival of new items. On `/home`
([ADR-0060](../../decisions/0060-only-a-workspace-has-a-left-pane.md)):
Workspaces, Needs you, Your cards, direct messages, Recent boards with the
count of changes since your last visit, the blog, and links to the public pages.
Pinning a board and finishing or moving a card from here are not built.

## What it needs

- A history that covers the whole workspace ([entities](./entities.md)).
- A per-person "last seen" mark per board and for Home.
- One read that returns grouped feed items, so Home costs one request.

Later, workspace dashboards (progress, who is busy, what is stuck) are
built from the same history, not from new tracking.
