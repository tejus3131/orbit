# Feature: Timeline and events

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-08 · **Describes:** current · **Cards:** n/a
**Purpose:** The per-card history: what changed, who changed it (human or agent), description diffs, and backlinks. It's backed by one event log.

## What it does (user's words)

"Every card has a timeline: created, renamed, moved, re-prioritised,
tagged, assigned, resolved, and every place it was mentioned. I can
expand a description change to see a diff. Changes made by an agent are
labelled, so I always know what an agent did and on whose behalf."

## Rules & limits

- **One log** (`events`, `0075_events_table.sql`, ADR-4) replaced
  `card_events` and `activity` (writers cut over in `0076`, old tables
  retired in `0078`).
- **Audience** (`0143`): `board` events are a board's history;
  `workspace` events record joining, leaving, role and team changes;
  `inbox` events are read only by the people they notified.
- **Readable:** board history wherever the board is readable
  (`events_select`). **Writable** by anyone with access to the board,
  viewers included (`events_insert`), through `log_event` (security
  invoker, latest in `0079`). The other audiences are written by database
  functions only.
- **Kinds written today:** `created`, `renamed`, `description`,
  `priority`, `moved` (only when the list changes; same-list reorders
  aren't logged), `tags`, `assignees`, `resolved` / `unresolved` (`0059`),
  and `mentioned` (backlinks, `0062` / `0065`).
- **Snapshots, not references:** `detail` stores `{id, name}` at write
  time, so history renders after a rename or deletion (`0058`).
  Description events store the full before and after text
  (`{from, to}`, `0063`).
- **Tag index:** `tag_ids[]` is derived by trigger from `detail`, never
  supplied by the writer (`0079`). It powers the tag pages.
- **Agent provenance:** `agent = true` is stamped by the
  `events_agent` trigger whenever the transaction carries
  `orbit.agent = 'true'`, which `mcp_exec` sets (`0085` §1).
  `connection_name` is stamped the same way (`0154`): a snapshot of the
  connection's name, null for people and for rows from before it.
- **Order:** by the bigint identity `id`, so bursts keep their order.

## Data

`events` (`actor_id`, `kind`, `entity_type`, `entity_id`,
`workspace_id`, `board_id`, `card_id`, `subject`, `audience`, `tag_ids`,
`detail`, `agent`, `connection_name`, `created_at`).

## Web surface

The timeline in the card drawer (`CardDrawer.tsx`). It loads the newest
100 events (`getCardEvents`, `src/lib/boards/events.ts`) and then takes live
rows from the board topic's `newEvents`. Description changes render as
a collapsible GitHub-style diff (`DescriptionDiffEvent.tsx`, `diff.ts`).
Backlink rows link to the exact message or comment. Agent rows carry an
agent badge with the connection's name. Tag pages read the same log by tag (`tag_event_rows`).

## MCP surface

`get_card_events` (paginated). Permission: `cards.read`.

## Network & failure behaviour

Events are written in the same request as the change (web) or the same
transaction (MCP). The web path calls `log_event` after the write, so a
failed log after a successful write leaves the change without its event
(the write isn't rolled back). Live rows arrive through the `events`
INSERT binding on the board topic.

> **Offline target ([ADR-0022](../../decisions/0022-offline-model.md)):**
> The card timeline will be disabled offline, with the reason shown. MCP
> event reads are online-only.

## Telemetry

The `card-timeline-open` perf mark → `panel_open`.

## Known gaps

- **The web timeline shows the newest 100 events.** Older ones are
  reachable only through MCP pagination.
- **Web writes aren't transactional with their event.** The MCP path is,
  because the whole op is one `mcp_exec` call.
- The drawer fetches events directly from a view (`getCardEvents`),
  contrary to the L5 contract (audit A-37).
