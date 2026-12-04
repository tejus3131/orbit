# Feature: Lists

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-01 · **Describes:** current · **Cards:** n/a
**Purpose:** The columns of a board: creating, renaming, describing, ordering, and deleting them.

## What it does (user's words)

"Lists are the columns on my board: To do, In progress, Done, or
whatever my workflow needs. I add them, rename them, give them a short
description, and remove empty ones."

## Rules & limits

- **Who:** anyone with `edit` on the board creates, updates, and deletes
  lists (`lists_write_edit`, `lists_update_edit`, `lists_delete_edit`,
  `0004_workspaces.sql`). Viewers read only.
- **Name** 1–80 characters (`0001`, `createList` / `updateList` in
  `src/lib/boards/lists.ts`). **Description** ≤ 2,000 (web and MCP truncate).
- **Position:** new lists append at an allocated position
  (`allocate_list_position`). Positions are fractional, so concurrent
  creates never collide (`0034_position_safety.sql`).
- **Delete refuses while the list holds any card**
  (`guard_list_delete`, latest in `0085_rebrand_orbit.sql`; the web
  pre-check is in `deleteList`). The only bypass is the purge path
  (`orbit.purge`), used when a whole board is purged.
- New boards start with To do / In progress / Done (`DEFAULT_LISTS`,
  `src/lib/boards/board.ts`).

## Data

`lists` (`board_id`, `name`, `description`, `position`, `client_op`).
Every change bumps `board_revisions` (`0032`).

## Web surface

Columns on `/b/[boardId]` (`BoardColumn.tsx`, `AddList.tsx`). Ops
`create-list`, `update-list`, `delete-list` in `src/lib/board-ops.ts`
apply instantly and relay to other viewers. `create-list` matches its
echo exactly through `client_op`.

## MCP surface

`create_list`, `rename_list`, `update_list`, `delete_list` (refuses while
cards remain). Permission group `lists` in `src/lib/mcp-permissions.ts`.

## Network & failure behaviour

Optimistic. A failed delete (cards remain) reverts the list and shows a
failure toast with the server's message. Lists fold from realtime
payloads without re-reading (`list-upsert` / `list-delete` in
`src/lib/board-fold.ts`).

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> Lists are readable; creating, renaming and deleting them are
> unavailable. MCP list tools are online-only.

## Telemetry

None specific to lists.

## Known gaps

- **"Move or resolve them first" is misleading.** The guard counts
  **resolved** cards too (`exists (… where c.list_id = old.id)`), and so
  does `deleteList`'s pre-check. Resolving a list's cards doesn't let you
  delete the list. You have to move the resolved cards elsewhere.
- **Role mismatch for agents:** the MCP permission picker offers "Delete
  lists" only to workspace admins (`role: 'admin'`), but RLS lets any
  editor delete a list on the web.
- No list reordering op in the registry. Drag-reorder of columns isn't a
  shipped feature (verify in UI).
