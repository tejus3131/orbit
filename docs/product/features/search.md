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

> **Offline target ([ADR-0022](../../decisions/0022-offline-model.md)):**
> Search will be local-only on the web, over warmed (cached) data. MCP
> search is online-only.

## Telemetry

`search_used` is in the playbook taxonomy but not in code.

## Known gaps

- No full-text ranking. Substring scans will slow down as data grows.
- Comments and chat aren't searchable on the web (MCP only).
