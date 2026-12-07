# Notifications and search

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code)  
**Review trigger:** notification kinds, delivery or search changes  
**Purpose:** Walk how a person learns what happened and finds things without losing their place.

Marks: **(new)** needs something Orbit does not have today.

## Notifications

### K1 · A notification arrives

**Wants:** to know, without being pulled away.
**Today:** a toast with a chime; clicking it navigates there at once.
**Proposed:** the bell's number goes up and a small card shows over the
middle pane: who, what, where. **Clicking expands that card where it is**,
with Go to it and Dismiss. The right panel, your open card and its tab do
not change.

| If                                             | Then                                     |
| ---------------------------------------------- | ---------------------------------------- |
| you're already looking at that comment or chat | marked read, nothing shows               |
| do not disturb is on                           | the number only                          |
| several arrive together                        | one note: "4 new"                        |
| you're typing                                  | the note waits until you pause **(new)** |

### K2 · Catch up in the bell

**Wants:** "what needs me?" One list in the panel, newest first, unread
marked, **Unread / All**. Several events on one card are one item ("Asha
and 1 more on #12") **(new)**.

Opening the bell borrows the right panel; closing it brings back what
was there.

**An item first expands where it is** **(new: showing context needs the
comment and card read together)**:

| Item                                       | Expanded shows                                         | Buttons                      |
| ------------------------------------------ | ------------------------------------------------------ | ---------------------------- |
| Mention in a comment or chat               | the message and the one or two before it               | Go to it · Dismiss           |
| New comment on your card                   | the unread comments                                    | Go to it · Dismiss           |
| Assigned to you                            | title, board, list, priority, start of the description | Go to card · Dismiss         |
| Mention in a description                   | the paragraph around it                                | Go to card · Dismiss         |
| Finished or reopened                       | who, when, the card                                    | Go to card · Dismiss         |
| Access request                             | who, for whom, which board, the words that caused it   | Give edit · Give view · Deny |
| Access given or denied                     | the board and by whom                                  | Go to board · Dismiss        |
| Access removed, role changed, team changed | what you can do now                                    | Dismiss                      |
| Workspace invite                           | workspace, inviter, role                               | Join · Decline               |

**Reading:** expanding marks that item read (decision 2). "Mark all read"
clears the number. Opening a card marks read only what you actually saw;
today opening a board or card marks its items read.

Today comments on your own cards arrive as quiet "chat activity" in a
folded section and don't count on the bell. Proposed: they count, and
there is no second section.

### K3 · Act from a notification

**Wants:** to decide: now, or not.

| Choice                               | Then                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| Go to it                             | the board changes if needed, the panel shows the exact spot, back (N1) returns |
| Dismiss or close                     | you are exactly where you were                                                 |
| Grant, deny, join, decline           | the item becomes the answer ("You gave Asha edit access")                      |
| the thing is gone or no longer yours | the item says so; no broken page                                               |

### K4 · A push on your device

**Wants:** to know while away. Offered once, after something would have
reached them. Tapping opens Orbit with that item expanded (decision 4).
Do not disturb silences it. Today a tap goes straight to the target, and
changes made by agents send no push.

### K5 · Make it quieter

**Wants:** less noise, without missing what matters. On a card or chat:
**Everything · Mentions · Nothing**. In You: do not disturb and work
hours. The bell keeps the record even when nothing pops.

## Search

### K6 · Search

**Wants:** to find a thing and look at it, usually without leaving.
**Today:** a separate page for cards only; comments and chat are
searchable only by agents.
**Proposed:** `⌘K` or the top-right button opens the panel with the
cursor in the box.

| Moment               | Shows                                                              |
| -------------------- | ------------------------------------------------------------------ |
| before typing        | recently opened cards and boards **(new)**                         |
| typing `#12` or `12` | that card first                                                    |
| typing words         | cards, boards, people, then comments and chat **(new on the web)** |
| narrowing            | board, person, tag, include finished                               |
| nothing found        | "Nothing matches", offer to include finished cards                 |

`↑ ↓` moves, `↵` opens. A card opens in the panel and the board behind
does not change; "Show on board" moves there. Closing the card returns to
the results with the words kept. A board result switches the board. Offline: search what is
saved on the device, and say so **(new)**.
