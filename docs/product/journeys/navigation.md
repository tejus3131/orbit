# Navigation and memory

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** routing, panels, history or saved view state changes  
**Purpose:** Define exactly what is remembered, what back does and what returns after a refresh, for every combination.

## The promise

**Back takes you to what you were looking at, as you left it.** So does a
refresh. This covers the board, card, tab, filter and how far you had
scrolled in each area.

Today: the router restores only the whole page's scroll position. Orbit's
boards, lists, panels and chat scroll inside their own boxes, so none of
that is kept.

## Four kinds of memory

| Where it is kept     | Holds                                                                         | Lasts                       |
| -------------------- | ----------------------------------------------------------------------------- | --------------------------- |
| **The address**      | page, board, card, card tab, chat, expanded, filters, search words            | forever; can be shared      |
| **The history step** | scroll of each area, what was under a glance, opened rows, keyboard selection | this tab, including refresh |
| **The device**       | left pane open or not, panel width, unsent drafts, last place per workspace   | this browser                |
| **Your account**     | collapsed lists, workspace colour, sounds, shortcuts, mutes                   | every device                |

A shared link carries only the first row. It never carries your scroll,
your filters' history or your collapsed lists.

## What the address holds

| Parameter         | Opens in the right panel                                   |
| ----------------- | ---------------------------------------------------------- |
| `card=<id>`       | that card                                                  |
| `chat=1` or an id | the board's chat, at that message                          |
| `settings=1`      | the board's settings                                       |
| `needs=you`       | the board's cards that wait for a person                   |
| `on=<board>`      | the panel belongs to that board, not the one in the middle |

## What adds a step

| You do                                                       | History                                                                 |
| ------------------------------------------------------------ | ----------------------------------------------------------------------- |
| open a page, board, card or chat; expand; pin search results | **adds** a step                                                         |
| switch card tab, change a filter or sort, scroll             | **updates** the current step                                            |
| open the bell, a peek, or the palette                        | a **temporary** step: back closes it; it vanishes once you go elsewhere |
| open a menu or a dialog                                      | nothing; back or `Esc` closes it first                                  |
| walk pinned results one after another                        | the first adds a step, the rest replace it                              |
| close the panel with `×`                                     | goes back if the step before is the same view without it, else adds one |
| collapse a list, resize, change colour or theme              | nothing: a preference, not a place                                      |
| switch workspace                                             | **adds** a step; back returns to the other workspace as you left it     |

## Every combination that matters

`A` and `B` are cards, `1` and `2` boards.

| You are at            | You do                           | Back gives                                                    |
| --------------------- | -------------------------------- | ------------------------------------------------------------- |
| board 1, card A       | click card B                     | card A, same tab and scroll                                   |
| board 1, card A       | open board 2 (A stays beside it) | board 1, card A                                               |
| board 1, card A       | open the bell                    | the bell closes; card A                                       |
| board 1, card A       | bell → Go to B on board 2        | board 1, card A                                               |
| board 1, card A       | `⌘K` → jump to card B            | board 1, card A                                               |
| board 1, card A       | See all results, pick three      | board 1, card A, results gone                                 |
| Home, halfway         | open a feed item                 | Home at the same place                                        |
| board 1, filtered     | open a person, then their card   | the person, then the filtered board                           |
| a card, expanded      | press back                       | the same card beside the board, or the page you expanded from |
| phone, pinned results | open a result                    | the results, same place                                       |
| typing a comment      | go anywhere                      | back finds the words still in the box                         |
| anywhere              | refresh                          | exactly here                                                  |
| opened from a link    | press the in-app back arrow      | the card's board, never off Orbit                             |
| first Orbit page      | system back gesture              | leaves Orbit, as any site would                               |

## When the old place is gone

| The step points at                | Back shows                                                   |
| --------------------------------- | ------------------------------------------------------------ |
| a card since finished             | the card, marked finished, with Reopen                       |
| a card moved to another list      | the card; the board keeps its scroll                         |
| a board you lost access to        | "You no longer have access", then back again works           |
| a retired board                   | the board, read only                                         |
| a deleted list or message         | the nearest neighbour; a deleted message shows its tombstone |
| content older than what is loaded | load around the saved item, then scroll to it                |

## Opening Orbit

| How you arrive                                | You get                                                |
| --------------------------------------------- | ------------------------------------------------------ |
| a fresh open or after signing in              | **the last page you were on** (`/open`), else **Home** |
| the landing page, `/`                         | the landing page, signed in or not                     |
| refresh, restored tab, back from another site | exactly where you were                                 |
| a link, email or push                         | the target                                             |
| the installed app, resumed                    | exactly where you were                                 |

## Phones and the installed app

- The system back gesture does everything above. It first closes menus,
  dialogs, the left pane and glances.
- The installed app has no browser buttons, so the top bar always has a
  back arrow when there is somewhere to go.
- Steps are added only in response to a tap: iOS Safari can skip history
  entries a script adds on its own.

## How to build it

1. Each history entry gets an id. The view record for that id lives in
   session storage, so it survives refresh.
2. Scroll is saved as **the item at the top plus an offset**, not pixels,
   because lists are windowed and content changes.
3. Restore order: address, then cached data, then layout, then scroll,
   once. If the person has already scrolled, leave them.
4. One navigation module owns this. Screens declare their scroll areas;
   none touches history itself.
5. Use the History API through the router. Move to the Navigation API,
   which reached all major browsers in January 2026, only with a fallback.

**Depends on:** chat and comments loading older pages. Today the web shows
the latest 100 chat messages and 30 comments, so a saved spot further up
cannot be restored.

## Tests that must exist

Each row of the combinations table is one browser test, run on desktop and
phone widths, plus: refresh on each page, and a link opened cold.
