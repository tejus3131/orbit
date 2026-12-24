# Feature: Cards

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-01 · **Describes:** current · **Cards:** #144, #118
**Purpose:** The unit of work: creating, editing, numbering, prioritising, moving, and resolving cards. Cards are never deleted.

## What it does (user's words)

"A card is a task. It has a title, a markdown description, a priority,
tags, and assignees. Every card gets a number like #42 that's unique in
my workspace, so I can reference it anywhere. I drag it between lists.
When it's done or no longer relevant I **resolve** it. It leaves the
board but is never lost, and I can bring it back."

## Rules & limits

- **Who:** `edit` access creates, updates, moves, and resolves
  (`cards_insert_edit`, `cards_update_edit`, `0004_workspaces.sql`;
  `resolve_card` checks `edit`, `0059`). Viewers read and comment.
- **Title** 1–200 characters (`0001`). **Description** ≤ 8,000
  characters, markdown with mentions (truncated by `updateCard` and
  `mcp_exec`).
- **Numbers** (`0023_teams_org_numbers_workspace.sql`): a `BEFORE INSERT`
  trigger (`assign_card_number`) takes the next value from
  `workspace_counters`, so `#N` is unique **across the workspace**, not
  per board. Search accepts `#N` or a bare `N` (`searchCards`, MCP
  `search`, `0096`).
- **Priority** (`0017`): `low` | `medium` | `high` | `urgent`, or none.
- **Position:** fractional. New cards append at an allocated position
  (`allocate_card_position`, `0034`). Moves set the position the client
  computed (`planDrop`, `src/lib/card-drop.ts`). The server rejects
  positions ≤ 0 or ≥ 1e15 (`moveCard`). A card can't move to another
  board's list (`moveCard`, plus a DB trigger).
- **Never deleted** (`0059_resolved_cards.sql`). `guard_card_delete`
  refuses every delete except purges (`orbit.purge`, latest in `0085`).
  MCP `delete_card` always refuses.
- **Resolve** (`resolve_card`, `0059`): sets `resolved_at` /
  `resolved_by`, hides the card from its list, and logs it. A resolved
  card stays editable and keeps logging, but can't be **moved** until
  unresolved (`moveCard`, `mcp_exec` `move_card`). **Unresolve**
  restores it to its list, or the board's first list if that list is
  gone, healing the position to a free midpoint.
- A card is created with a title only. Other fields are edited after.

## Data

`cards` (`number`, `title`, `description`, `priority`, `position`,
`list_id`, `board_id`, `created_by`, `resolved_at`, `resolved_by`,
`client_op`), `card_counters` (comment count), `card_tags`,
`card_assignees`, `events` (timeline). See
the timeline-and-events spec (part 2 of the product docs).

## Web surface

- Card faces in columns (`CardFace.tsx`). Drag and drop between and
  within lists (`card-drop.ts`).
- The card drawer (`CardDrawer.tsx`): title, description editor with
  mentions (`SmartTextarea.tsx`), priority, tags (`TagInput.tsx`),
  assignees, comments, timeline, resolve. Deep link `/b/<id>?card=<cardId>`.
- Resolved cards are listed in board settings for unresolving, and in
  search with the resolved filter.

## MCP surface

`create_card` (appends to a list), `update_card` (title, description,
priority, **full replacement** sets of `assignees` and `tag_ids`),
`move_card` (omit `position` to append), `get_cards` (a list or a whole
board, paginated; open cards unless `status` says otherwise; briefs without
descriptions), `get_card` (one card in full, by id or number, `0152`),
`get_card_events`, `delete_card` (always refuses). Permission group
`cards`: `read`, `create`, `update` (update + move), and `delete`, which
is labelled "Resolve cards" and grants `resolve_card` / `unresolve_card`.

## Network & failure behaviour

All card ops are optimistic (`create-card`, `update-card`, `move-card`,
`resolve-card` in `src/lib/board-ops.ts`). They apply instantly, relay
to other viewers, and retire on the database echo. A failure reverts the
card and shows a toast (`FailureToasts.tsx`) with a Retry. The ACK
timeout is 10 s and peers' predictions expire after 15 s
(`src/lib/sync/engine.ts`). A write already being sent when the connection
drops stays queued on the device and is sent on reconnect (#144).

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> Cards are readable; creating, editing, moving, resolving and
> unresolving are unavailable. MCP card tools are online-only.

## Telemetry

`card_created` (on the echo of `create-card`), `card_completed` (fired
on **resolve**) and `card_moved` (on the echo of the drag's own move
op — the heals a degenerate drop re-spreads never count), all from
`src/components/board/route/create-board-ops.ts`. `tag_applied` fires
from the same file when a card edit applies a tag the card didn't have
(`kind: card`).

## Known gaps

- **Agents can't resolve cards.** `resolve_card` / `unresolve_card`
  exist in `mcp_exec` and in the permission taxonomy, but there's **no
  tool** in `TOOLS` (`supabase/functions/mcp/tools.ts`). Meanwhile
  `delete_card`'s description says "use resolve_card instead".
- **Web writes aren't atomic.** `updateCard` replaces tags and assignees
  as a delete followed by an insert, in about 13 sequential calls (audit
  A-34). A failure part-way can leave a card without its tags.
- **Due dates don't exist**, although the `card_created` property
  `has_due_date` is sent (always `false`).
- The persistent outbox (#144) and per-panel error boundaries (#118)
  aren't shipped yet.
