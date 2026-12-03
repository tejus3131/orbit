# Feature: Search

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-01 · **Describes:** current · **Cards:** n/a
**Purpose:** Finding cards on the web and, through MCP, cards, comments, messages, and boards, always limited to what the person can see.

## What it does (user's words)

"Search is like GitHub issues: I type text or `#42`, then filter by tag,
priority, assignee, creator, board, or resolved state, including 'cards
with no assignee'. Clicking a result opens the card on its board. My
agent can also search comments and chat messages by author, team, and
date."

## Rules & limits

- **Visibility:** RLS decides. Results only include rows on boards the
  caller can see, on both web and MCP (`0042_global_search.sql`).
- **Web (`searchCards`, `src/lib/boards.ts`), cards only:**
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
  - at most **200** rows, exact number matches first (if the query is
    one), rest newest `updated_at` first
- **MCP (`search`, `0042`, number lookup `0096`):** `type` = `card` |
  `comment` | `message` | `board` | `all`, plus `query` (substring),
  `author_id`, `team_id` (author's team), `board_id`, `tag_id`,
  `priority`, and `from` / `to` (ISO 8601 on `created_at`, or
  `updated_at` for boards). Cursor pagination, 1–200 per page. Results
  carry a type plus the board name and card number and title. A bare
  integer or `#N` query is the same card-number lookup as the web:
  exact number matches first (each workspace the connection can see
  can own one), then text matches on the digits; number-query cursors
  carry a third rank segment so later pages keep that order.

## Data

Reads `cards`, `card_tags`, `card_assignees`, `boards`, `card_comments`,
`board_messages`. There's no search index (no full-text search; `ilike`
scans).

## Web surface

`/search` (`src/routes/search.tsx`). The filter bar is live from the
workspace stream (members, tags, boards). Results deep-link to
`/b/<board>?card=<id>`.

## MCP surface

`search` (permission `search.read`, which needs `boards.read`).

## Network & failure behaviour

Online only. The results list isn't cached. The filter options paint
from the `ws-detail:<id>` cache.

## Telemetry

`search_used` is in the playbook taxonomy but not in code.

## Known gaps

- **Web search isn't limited to the current workspace** unless boards
  are selected. With no board facet the query spans every workspace the
  user can see (`searchCards` has no workspace filter).
- **Tag and "untagged" filters apply after the 200-row cap**, in
  application code. A tag filter can miss matches beyond the newest 200
  cards.
- **Number-match ranking applies after the same 200-row cap**: the fetch
  stays one newest-`updated_at` query, so with 200+ newer text matches
  visible, the exact number match can fall outside the page (rare for
  multi-digit queries, possible for single digits on large workspaces).
- No full-text ranking. Substring scans will slow down as data grows.
- Comments and chat aren't searchable on the web (MCP only).
