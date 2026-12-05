# Feature: Lists

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-05 · **Describes:** current · **Cards:** #268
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
  `src/lib/boards/lists.ts`). **Description** ≤ 2,000 — refused, not
  truncated (#272): an over-length description fails with the catalogue's
  VALIDATION text on the web (`listDescriptionError`,
  `src/lib/boards/helpers.ts`), the MCP edge schema refuses agents at the
  same cap, and nothing ever cuts silently.
- **Position:** new lists append at an allocated position
  (`allocate_list_position`). Positions are fractional, so concurrent
  creates never collide (`0034_position_safety.sql`).
- **Delete (#268): a list with no OPEN cards can be deleted; resolved
  cards do not count.** Only a person deleting it removes it (nothing
  deletes a list automatically), and a list holding any open card is
  refused with the catalogue's PRECONDITION text ("this list still has
  open cards — move or resolve them first"). The row is never removed —
  `cards.list_id` would cascade their history away (`0115` marks it
  `deleted_at`/`deleted_by` instead, and the lists SELECT policy hides
  it everywhere). A deleted list is frozen: no rename, no revive, and
  no card can be created, moved or reordered into it (trigger guards);
  the one exception is the same audit treatment every author column
  gets — deleting the deleter's account nulls `deleted_by`
  (`0011`), and nothing else about the row changes. The sanctioned
  row-delete bypass is the purge path (`orbit.purge`), used when a
  whole board is purged; the hard-delete backstop (`guard_list_delete`,
  latest in `0126`) matches the open-cards rule itself — it refuses
  while an open card remains and steps aside once every card is
  resolved (#225) — but the card capsule guard (`guard_card_delete`)
  still refuses the list→cards cascade there, so even a stray hard
  delete cannot erase resolved-card history; the row stays.
- New boards start with To do / In progress / Done (`DEFAULT_LISTS`,
  `src/lib/boards/board.ts`).

## Data

`lists` (`board_id`, `name`, `description`, `position`, `client_op`,
`deleted_at`, `deleted_by`). Every change bumps `board_revisions`
(`0032`). A deleted list's row stays (its resolved cards reference it)
but is invisible to every reader: RLS is the one gate, so the board
snapshot, the offline cache it feeds, pickers and move targets built
from the store, and the MCP `get_board` / `get_board_full` lists all
stop seeing it in the same place (`0115`). Its resolved cards stay
findable wherever resolved cards are shown — unresolving one lands it
in the board's first live list (the trail records "previous list
deleted"), and an all-deleted board refuses with "add a list first".

## Web surface

Columns on `/b/[boardId]` (`BoardColumn.tsx`, `AddList.tsx`). Ops
`create-list`, `update-list`, `delete-list` in `src/lib/board-ops.ts`
apply instantly and relay to other viewers. `create-list` matches its
echo exactly through `client_op`.

## MCP surface

`create_list`, `rename_list`, `update_list`, `delete_list` (refuses
while OPEN cards remain; resolved cards never count). Permission group
`lists` in `src/lib/mcp-permissions.ts`.

## Network & failure behaviour

Optimistic. A failed delete (open cards remain) reverts the list and
shows a failure toast with the server's message. Lists fold from realtime
payloads without re-reading (`list-upsert` / `list-delete` in
`src/lib/board-fold.ts`). A delete is an UPDATE that hides the row, so
the lists channel is not shown it — the op's `list.deleted` trail row
carries the signal and folds as `list-hide`: an already-open board drops
the list in one frame while its resolved cards stay (`src/lib/boards/stream.ts`).

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> Lists are readable; creating, renaming and deleting them are
> unavailable. MCP list tools are online-only.

## Telemetry

None specific to lists.

## Known gaps

- No list description editing surface on the web yet — descriptions are
  set through the MCP `update_list` tool. When an editor lands it must
  pre-validate with `listDescriptionError` before sending (#272).
- No list reordering op in the registry. Drag-reorder of columns isn't a
  shipped feature (verify in UI).
- The account data export reads `lists` through the same RLS gate, so a
  deleted list is absent from it while its resolved cards are not —
  their `list_id` dangles in the export.
