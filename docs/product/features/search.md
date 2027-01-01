# Feature: Search

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2027-01-01 · **Describes:** current · **Cards:** n/a
**Purpose:** Finding cards on the web and, through MCP, cards, comments, messages, and boards, always limited to what the person can see.

## The palette (`⌘K`)

Search or jump from any signed-in page. Card #175.

**Layout.** Phone (< 600px): the whole screen, with a Cancel button (there is
no `Esc`). Tablet and desktop: a 560px box near the top over the page. No
motion. Key hints show only with a fine pointer.

**Finds**, in this order: places to go, boards, people, teams, cards, tags,
then actions. A number (`12`, `#12`) puts that card first, finished or not.
Each result opens its canonical address (`/w/:ws/b/:id`, `?card=`,
`/w/:ws/p/:person`, `/w/:ws/t/:team`, `/w/:ws/tags/:tag`). Scope is the
current workspace; other workspaces are a "Workspace: …" row away.

| Prefix | Lists            |
| ------ | ---------------- |
| `>`    | actions          |
| `@`    | people and teams |
| `#`    | tags             |

**Keys.** `⌘K` / `Ctrl K` opens and closes, `↑` `↓` move, `↵` goes or does,
`⌘↵` shows every card result, `Esc` closes and leaves the screen untouched.

**States.**

| State    | Shows                                                                         |
| -------- | ----------------------------------------------------------------------------- |
| empty    | the last five places, then what this screen can do, then the rest             |
| typing   | saved matches at once; the server's cards replace them without moving the row |
| no match | what was typed, and the row that searches all cards                           |
| offline  | says so; finds saved boards' cards, people, teams and tags; writes disabled   |
| failed   | says so, and shows the saved cards                                            |

**Data.** Boards come from the frame's boards engine; people, teams and tags
from the workspace detail (saved copy first); offline cards from the saved
board snapshots.

**Not yet:** messages and comments (agents can search them), back closing the palette, and pinned results in the right panel.

## What it does (user's words)

"Search is like GitHub issues: I type text or `#42`, then filter by tag,
priority, assignee, creator, board, or resolved state, including 'cards
with no assignee'. Clicking a result opens the card on its board. My
agent can also search comments and chat messages by author, team, and
date."

## Rules & limits

- **Visibility:** RLS decides, and the web search is scoped to the
  current workspace. Results only include cards on the current
  workspace's boards that the caller can see; MCP results only include
  rows the caller can see across their workspaces (`0042_global_search.sql`).
  Web search also excludes retired boards (#268) — a retired board's cards
  exist but stay out of the default search until it's revived; MCP
  reads keep seeing them (an agent can still be pointed at one, the
  same way a link still opens it).
- **Web (`searchCards`, `src/lib/boards/search.ts`), cards only:**
  - a bare integer or `#N` is a card-number lookup: cards carrying
    that number first, then the usual text matches. Card numbers are
    unique per workspace (`0023`), so at most one card per workspace
    matches — every workspace the user can see is returned. Numbers are
    normalized (`#004` = `4`), and a lone `#` is a text query.
  - otherwise it's a case-insensitive substring match on title **or**
    description (`ilike`).
  - facets: tags, priorities, assignees, creators, boards
    (multi-select; `__none` means "missing"), plus unassigned, no
    priority, untagged
  - resolved: `unresolved` (default) | `resolved` | `both`
  - at most **200** rows, newest `updated_at` first. A number query
    fetches its exact matches separately and lists them first, so the
    cap never drops the named card. The tag filter applies in SQL,
    before the cap, so matches beyond the newest 200 cards still surface
- **MCP (`search`, `0042`, number lookup `0096`):** `type` = `card` |
  `comment` | `message` | `board` | `all`, plus `query` (substring),
  `status` (`open` by default, `resolved`, `all`; a card number is found
  whatever its state), `assignee` (`me`, a person or a group; a person
  includes their groups), `author_id`, `team_id` (author's team),
  `board_id`, `tag_id`, `priority`, and `from` / `to` (ISO 8601 on `created_at`, or
  `updated_at` for boards). Cursor pagination, 1–200 per page. Results
  carry a type, the board and author names, and the card's number, title
  and list; a text over 300 characters is cut to the part that matched
  (`0152`). A bare
  integer or `#N` query is the same card-number lookup as the web:
  exact number matches first (each workspace the connection can see
  can own one), then text matches on the digits; number-query cursors
  carry a third rank segment so later pages keep that order.

## Data

Reads `cards`, `card_tags`, `card_assignees`, `boards`, `messages`. There's no search index (no full-text search; `ilike`
scans).

## Web surface

`/search` (`src/routes/search.tsx`). One box and a row of filter buttons that
edit the same query string, which is the address (`?q=`), so back, refresh
and a shared link restore it. The older `?tag=`, `?priority=`, `?resolved=`
and `?board=` links become words of the query.

| Word                                         | Means                     |
| -------------------------------------------- | ------------------------- |
| `is:open` (default), `is:finished`, `is:any` | card status               |
| `board:`, `tag:`                             | by name; quote two words  |
| `assignee:`, `creator:`                      | a name or `me`            |
| `priority:`                                  | urgent, high, medium, low |
| `none` (assignee, tag, priority)             | cards missing it          |

Values of one filter are alternatives; different filters narrow. A name that
matches nothing says so instead of being ignored.

**Keys.** `/` opens the page with the box focused; `↑` `↓` walk the results.

With no current workspace (a shared link on a new device) the page asks you to
pick one. "No tags" and a named tag exclude each other in the filter menu. A
person with no display name is listed, and matched, by email.

**States.** Searching, results with a count, the 200-card cap, no match (with
Clear all), an unknown name, a failed search (Retry, never "0 results"), and
offline: the saved boards are searched and the page says so.

## MCP surface

`search` (permission `search.read`, which needs `boards.read`).

## Network & failure behaviour

Offline the page searches the saved `board:<id>` snapshots; filter options
paint from the `ws-detail:<id>` cache.

> MCP search is online-only ([ADR-0022](../../decisions/0022-offline-model.md)).

## Telemetry

`search_done` (`filters`, `has_words`, `results`, `offline`, `ms`), never the words.

## Known gaps

- No full-text ranking. Substring scans will slow down as data grows.
- Comments and chat aren't searchable on the web (MCP only).
- MCP `search` does not take the web's query words yet.
- No sort choice and no paging past the first 200.
