# Feature: Boards and access

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-07 · **Describes:** current · **Cards:** #75→#111, #115, #118, #221, #250
**Purpose:** Boards, who can see and edit each one, view-only access, and access delegation.

## What it does (user's words)

"A board holds lists of cards for one stream of work. I decide who can
see it and who can edit it, per person or per team. Someone can be a
viewer: they read everything and comment on cards, but can't change the
board. I can let editors invite others themselves."

## Rules & limits

- **Effective access** (`user_board_access`, latest in
  `0112_workspace_owns_boards.sql`). Membership of the board's
  workspace is the precondition (ADR-0024): a non-member gets **no
  access** whatever the creator pointer, an override or a team seat
  say. For a member, the first match wins:
  1. a personal override (`board_access.access`: `edit` | `view`). This
     wins even over an admin's role.
  2. the creator pointer (`boards.owner_id`) → `edit`
  3. workspace owner/admin → `edit`
  4. a team grant (`board_team_access`). `edit` if any of the user's
     teams has edit, otherwise `view`
  5. otherwise **no access**. A plain workspace member doesn't see
     boards they weren't granted.
- **The workspace owns its boards** (ADR-0024, `0112`). When a
  membership ends — leave, removal, account deletion — the boards the
  person created pass to the workspace's owner, and their overrides
  and team seats go with the membership (0108); re-joining starts
  fresh, nothing comes back. Deleting a profile keeps the boards
  (`boards.owner_id` is `ON DELETE SET NULL` off profiles, not
  CASCADE), and the membership cascade hands them over in the same
  statement.
- **View access:** reads everything, and can comment on cards
  (`comments_insert_member` needs any access, `0004`). Can't post in
  board chat (`board_messages_insert` needs `edit`, `0023`) or change
  boards, lists, or cards (`boards_update_edit`, list and card policies).
  MCP writes on a view-only board return a read-only error
  (`mcp_write_error`, `0053`).
- **Create:** `boards_insert_member` (latest in
  `0098_board_creation_setting_rls.sql`) admits workspace owners/admins
  always, and other members only under the workspace's board-creation
  policy (`admins` / `team_admins` / `everyone`, via
  `user_can_create_boards`). The same rule is pre-checked by
  `createBoard` (`src/lib/boards/board.ts`) and `mcp_exec` for their
  friendlier errors; the policy is the enforcement. New boards get
  three lists: To do, In progress, Done (`DEFAULT_LISTS`).
- **Name** 1–80 characters (`0001`). **Description** ≤ 4,000 (web and MCP
  truncate).
- **Retire** (`#268`, the end-of-life for boards): the same right as the
  old delete — a member creator or workspace owner/admin
  (`boards_delete_admin`, latest in `0112`; the creator clause needs
  the membership too) — and only when no card is still open
  (`set_board_retired`). A retired board leaves the dashboard, the
  pickers and the default search, and turns read-only for every writer
  (per-table triggers, `0119`); its cards, chat and history are kept,
  links and mentions still open it, and a workspace owner/admin revives
  it from workspace settings (`revive_board`). Nothing is deleted —
  hard delete is a database rule with no user surface: a board that
  ever had a card or a chat message never deletes
  (`guard_board_delete`, latest in `0119`).
- **Access delegation** (`boards.access_delegation`, `0021`): off by
  default. When on, anyone with `edit` may grant access. When off, only
  workspace owners/admins can, plus team admins on boards their team can
  edit (`user_is_team_admin_on_board`, `0024`). Changing the flag itself
  is owners/admins only, enforced at every surface: the web server
  function (`updateBoard`, `src/lib/boards/board.ts`), MCP `update_board`, and
  the settings UI, which shows members a read-only status line instead
  of the switch (#115).
- **Revision cursor:** every board-scoped change bumps
  `board_revisions.revision` in the same transaction (`0032`).

## Data

`boards` (`name`, `description`, `owner_id`, `workspace_id`,
`access_delegation`, `retired_at`, `retired_by`), `board_access`,
`board_team_access`, `board_revisions`. Notifications `access_granted`,
`access_revoked`. `boards.owner_id` is the creator pointer — provenance the
workspace owns (nullable; only the departed-member handover moves it, `0112`).

## Web surface

- `/`: the dashboard's board list (the workspace topics' board notices, `src/lib/boards/rt-dashboard.ts`).
- `/b/[boardId]`: the board. **Settings** is a tab of the board's side
  panel (`BoardSettings.tsx`): name, description, delegation, per-person
  and per-team access, resolved cards, and — for the retire right — the
  Retire section (#268): it says what stays, refuses while cards are
  open, and one deliberate click retires. The delegation switch renders
  for workspace owners/admins only; members read a status line
  ("Members can grant access: on/off — set by workspace owners and
  admins") and have no way to flip it (#115). A retired board renders
  read-only everywhere (`canEdit` honors `retired_at`).
- Signed-out visits to `/b/…` redirect to sign-in and come back
  (`src/server/auth-guard.ts`, #105). A signed-in visitor with no access
  sees the denied state.
- Access changes flip an open board between edit and view in place (the
  `access-changed` relay op plus the guarded `myAccess`, in
  `src/components/board/route/create-workspace-sync.ts` and
  `create-board-actions.ts`).

## MCP surface

`list_boards`, `get_board` (both include `your_access`),
`get_board_full` (legacy, unbounded), `create_board`, `rename_board`,
`update_board`, `delete_board` (retires, `#268`), `revive_board`,
`grant_board_access`. Permission group `boards`: `create` is offered only
when the workspace policy allows it, and `delete` (retire & revive)
needs admin (`src/lib/mcp-permissions.ts`).

## Network & failure behaviour

Board edits are optimistic (`update-board` op). A denied or missing
board renders the `denied` state from the snapshot. A retired board's
read-only flip and its dashboard disappearance arrive through the boards
realtime UPDATE (the board topic's notice re-reads it; the dashboard's retire relay
drops it in one frame, `#268`). Offline: the board paints from the
IndexedDB cache (`board:<id>`) and is read only.

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> A previously opened board stays readable (cached). Creating,
> renaming and deleting boards, granting or revoking access, requesting
> access and the delegation flag are unavailable, with the reason shown.
> MCP board tools are online-only.

## Telemetry

Open time is the `board-open` perf mark, reported as `page_open`.
`board_created` fires on the create op's echo retirement
(`src/routes/index.tsx`); `is_from_template` is always `false` — no
templates exist yet.

## Known gaps

- **The dashboard re-snapshots on a matching change** (audit A-32's
  wake cost): any team or member change in the viewer's workspaces
  re-snapshots their dashboard. (#126 scoped the bindings, so a change
  in a workspace the viewer doesn't belong to no longer wakes them at
  all — the re-snapshot remains for the viewer's own workspaces, which
  is the #133 delivery gap.)
- No error boundary: a failing board read takes down the page (#118).
