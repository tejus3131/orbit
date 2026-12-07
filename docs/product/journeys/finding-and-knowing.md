# Notifications and search

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** notification kinds, delivery or search changes  
**Purpose:** Walk how a person learns what happened and finds things without losing their place.

Marks: **(new)** needs something Orbit does not have today.

## Notifications

### K1 · One arrives while you're here

**Wants:** to know without being pulled away. The bell's number goes up and
a small card shows over the middle: who, what, where. **Clicking expands it
there**, with its actions. Your open card and tab do not change.
Today: a toast with a chime; clicking navigates at once.

| If                                 | Then                       |
| ---------------------------------- | -------------------------- |
| you're looking at that very thread | marked read, nothing shows |
| do not disturb                     | the number only            |
| outside your work hours            | only direct mentions show  |
| several at once                    | one card: "4 new"          |
| you're typing                      | it waits until you pause   |
| Orbit is open in another tab too   | one tab sounds             |

### K2 · Catch up in the bell

**Wants:** "what needs me?" One list in the right panel, newest first,
**Unread · All**, filters for mentions, assigned, requests, invites.
Several events on one thing are one item ("Asha and 1 more on #12"). Close
it and what was there returns. Home's **Needs you** shows the same items.

### K3 · Act on one

**An item expands where it is** before you decide.

| Kind                               | Expanded shows                              | Actions                      |
| ---------------------------------- | ------------------------------------------- | ---------------------------- |
| mention in a comment or chat       | that message and the two before it          | Reply · Go to it             |
| new comment on your card           | the unread ones                             | Reply · Go to it             |
| assigned to you                    | title, board, list, priority, start of text | Open · Unassign me           |
| mention in a description           | the paragraph around it                     | Open                         |
| finished or reopened               | who, when, the card                         | Open · Reopen                |
| access request                     | who, for whom, which board, the words       | Give edit · Give view · Deny |
| access given, denied, removed      | the board and by whom                       | Open                         |
| role changed, team changed         | what you can do now                         | Open                         |
| workspace invite                   | workspace, inviter, role                    | Join · Decline               |
| removed from a workspace **(new)** | by whom                                     | none                         |
| someone left (to owners) **(new)** | their open cards                            | Reassign                     |
| unblocked, sprint ending (later)   | the card or sprint                          | Open                         |

- **Reply** works inside the item **(new)**.
- **Go to it** shows the exact spot; back returns to where you were before
  the bell.
- An answered request becomes the answer: "You gave Asha edit access".
- A thing now gone or hidden says so; no broken page.
- **Dismiss** removes it from Unread; "Mark unread" brings it back.
- **Later** hides it until a chosen time **(new)**.

Expanding marks it read. Opening a card marks only what you actually saw;
today opening a board marks all of its items read.

### K4 · A push while you're away

**Wants:** to know. Offered once, after something would have reached them.
A tap opens Orbit with that item expanded. Do not disturb silences it.
Agent-caused ones push too (today they don't, #276). If push is blocked by
the browser, say how to fix it under **You → Notifications**, once, not as
a box on every load (#336).

### K5 · Make it quieter

On a card, chat or board: **Everything · Mentions · Nothing**. Followers (a
card's creator and assignees) start on Everything for that card. Under
**You**: do not disturb, work hours, sounds, push, email. The bell keeps
the record even when nothing pops.

### K6 · Home's feed

See [Home](./home.md). It never notifies.

## Search

### K7 · Jump (`⌘K`)

**Wants:** to get to a thing they can name. Type, `↵`, gone. See
[Commands](./commands.md).

### K8 · Explore (See all results)

**Wants:** to dig. `⌘↵` or `/` pins results in the right panel; a picked
one opens large in the middle; `↑` `↓` walks them.

| Part    | Behaviour                                                                             |
| ------- | ------------------------------------------------------------------------------------- |
| finds   | cards, comments, chat, boards, people, tags (comments and chat are agent-only today)  |
| filters | status (open, finished), board, person, creator, tag or no tags, priority, date range |
| sort    | updated, created, name; either way                                                    |
| typing  | `board:` `tag:` `assignee:me` `is:finished` work too and show as the same chips       |
| clear   | one **Clear all**                                                                     |
| address | words, filters and sort are in it                                                     |
| limits  | "Showing the first 200 · Load more"                                                   |
| failure | an error with Retry, never "0 results"                                                |
| offline | searches what is saved, and says so                                                   |

### K9 · Browse a tag

**Wants:** everything on a topic. A tag has **Cards** (the same filters)
and **History** (every use and mention), each entry once.
