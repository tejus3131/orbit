# Feature: Tags

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-13 · **Describes:** current · **Cards:** n/a
**Purpose:** The workspace's shared vocabulary: create, apply, rename, describe, merge. Tags are never deleted.

## What it does (user's words)

"Tags are labels shared across every board in my workspace. Anyone can
create one while tagging a card. Admins rename them or merge duplicates.
Each tag has a page showing every card and every mention of it, so a tag
works like a topic."

## Rules & limits

- **Scope:** per workspace, unique `(workspace_id, name)` (`0019`).
- **Name:** 1–24 characters, stored **lowercase** (`0019`,
  `findOrCreateTag` / `updateTag`). **Description** ≤ 500 characters
  (`updateTag`, `src/lib/tags.ts`).
- **Create:** any workspace member (`tags_insert_member`, `0019`).
  Typing a new tag on a card creates it (`findOrCreateTag`,
  `src/lib/boards/cards.ts`).
- **Apply to a card:** needs `edit` on the card's board (`card_tags`
  policies, `0019`/`0040`).
- **Rename / describe:** workspace owners and admins only
  (`tags_update_admin`, `0040`). A rename keeps every chip link alive,
  because links point at `tag:<uuid>` and the label resolves at render
  time.
- **Undeletable** (`0067_tags_undeletable.sql`; `guard_tag_delete`,
  latest in `0085`). Deletes are refused with "rename the tag or clear
  its description instead". The MCP `delete_tag` op was removed.
- **Merge** (web and MCP, admins): moves every card from the source to the
  target, retargets every `[label](tag:<uuid>)` chip href citing the
  source to the target in chat, comments and descriptions (labels stay
  as written; tombstoned rows are left as history; `0127`), then deletes
  the source through the purge path (`merge_tags` in `mcp_exec`,
  `0085` / `0122` / `0127`). The tags must be in the same workspace and
  must differ.
- RLS on `tags` / `card_tags` was only **enabled** in `0040`. Before that
  the policies existed but didn't apply.

## Data

`tags` (`workspace_id`, `name`, `description`), `card_tags`. `events`
rows carry a derived `tag_ids[]` index (`0079`) so a tag's history is an
indexed read (`tag_event_rows`, `0072` / `0077`). Mentions of a tag are
markdown links `[name](tag:<uuid>)` in chat, comments, and descriptions
(`0064_tag_mentions.sql`).

## Web surface

- Tag input on a card (`TagInput.tsx`), chips everywhere (`TagChip.tsx`).
- `/w/[workspaceId]/tags`: the tag hub (counts via `getTagCardCounts`);
  any member creates a tag here.
- `/w/[workspaceId]/tags/[tagId]`: one tag's page (every mention, paged by
  `getTagEvents`, and a link to its cards). Admins edit name and description
  in one dialog, and merge the tag into another from its menu: the dialog
  says how many cards move and that it can't be undone.
- Tags are the **only** entity in the L2 store today
  (`src/lib/entity-store.ts`). A rename updates every chip in one frame.

## MCP surface

`list_tags` (paginated), `create_tag`, `rename_tag` (admin),
`merge_tags` (admin). Tags are applied with `update_card`'s `tag_ids`
(full replacement). Permission group `tags` in
`src/lib/mcp-permissions.ts`. Its `delete` action is labelled "Merge
tags".

## Network & failure behaviour

Tag renames arrive as realtime `tag-upsert` events and fold into chips
in memory with no re-snapshot (`board-fold.ts`, ADR-3). Applying tags is
part of the optimistic `update-card` op.

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> Applying tags to a card is unavailable (it is part of the card edit).
> Creating, editing and merging tags are disabled.

## Telemetry

`tag_applied` fires when a card edit applies a tag the card didn't
have (`kind: card` — the drawer's tag input, the only surface today;
`src/components/board/route/create-board-ops.ts`). The cache counters
report `entity_type: tag` (`cache_hit` / `cache_miss`).

## Known gaps

- Applying tags on the web is delete-then-insert (not atomic, audit
  A-34).
