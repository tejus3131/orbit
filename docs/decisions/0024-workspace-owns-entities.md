# ADR-0024: The workspace owns its entities — board access requires membership

**Status:** Accepted; the creator handover is superseded by ADR-0031 · **Date:** 2026-12-04 · **Implementation:** card #250 (boards)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-04

## Context

`boards.owner_id` records who created a board and carries creator
rights. The tenancy model says a board belongs to its workspace, so
every relation a person has to a board, that pointer included, is
defined through workspace membership. Card #250 locks that rule and
has the schema enforce it in one place. It also settles what account
deletion does to boards, which are workspace content.

## Decision

1. **Membership is the precondition of every board right.**
   `user_board_access` and `user_board_access_for` return NULL for a
   non-member of the board's workspace — whatever the creator pointer,
   a `board_access` row or a team seat say. The row policies
   (`boards_select_member`, `boards_delete_admin`), the audience
   helper (`chat_audience_level`), the card-description mention fan-out
   (`notify_card_description_mentions`) and the definer ops that state
   board visibility (`mcp_set_board_access`,
   `mcp_set_board_team_access`, `mcp_resolve_access_request`) all read
   the same ladder; `mcp_check_mention_access` inverts it.
   `notify_chat_mentions` already enumerates `workspace_members`, so
   it needed no change. Web-side, `filterInaccessible`
   (`src/server/notify.ts`) states the same rule.
2. **The ladder stands for members.** A personal override beats
   everything; then the creator pointer gives edit; then the workspace
   owner/admin role gives edit; then team grants fill the gap. A
   current member who created a board keeps edit unless an override
   says otherwise, and keeps delete.
3. **Relations never outlive membership.** When a membership ends —
   leave, removal, account deletion — `clear_departed_member_access`
   hands the boards the departing person created to the workspace's
   owner. The leave op has already moved `workspaces.owner_id` by the
   time the trigger runs; when the departed person still holds that
   pointer, another owner-tier member takes the boards. Their
   overrides and team seats go as they did (0108). A returning member
   starts fresh: nothing comes back.
4. **The creator pointer is provenance, and only internal writers move
   it.** `guard_board_columns` (0093) still refuses every client write
   to `owner_id`. Two allowances, both structural: the FK's own
   account-deletion unlink (`ON DELETE SET NULL`, reachable only
   inside trigger processing — `pg_trigger_depth() > 1`), and the
   handover's own update — inside its flag window, run as the role
   that owns the handover function, to the workspace owner (or, under
   the fallback shape, an owner-tier member). A client-set flag opens
   nothing: the role check is the gate; a client UPDATE never reaches
   the unlink branch: trigger depth 1 is where clients live.
5. **Account deletion keeps the boards.** `boards.owner_id`'s
   `ON DELETE CASCADE` (0001) becomes `ON DELETE SET NULL` — 0011's
   treatment for provenance columns, applied to boards — and the
   column becomes nullable for that one writer. The membership
   cascade (`workspace_members.user_id`) runs the handover in the same
   statement, so the pointer lands on the workspace owner. A workspace
   still needs its owner (`workspaces.owner_id`), and
   `guard_workspace_delete` refuses to remove one that has other
   members or cards.
6. **One backfill.** Boards whose creator is not a member of their
   workspace pass to the workspace's owner (0112, same statement as
   the rule).

Deliberately unchanged — the other profile-referencing FKs that delete
workspace content when an account goes: `workspaces.owner_id`,
`workspace_members.user_id`, `board_access.user_id`,
`card_comments.user_id`, `card_attachments.user_id`,
`card_assignees.user_id`, `team_members.user_id`,
`board_messages.user_id`, `notifications.user_id` (all `CASCADE`;
`cards.created_by`/`resolved_by` and the actor/subject columns are
already `SET NULL` by 0011). Those rows are the user's own activity,
not a workspace's structure; boards were the exception this ADR fixes.

## Consequences (good, bad, and what this rules out)

- **Good:** access has one rule in one place, and the workspace keeps
  its boards whatever happens to the account that created them.
- **Good:** the insert-with-returning path (0007) still works — the
  creator is always a member (`boards_insert_member` requires it), so
  the pointer-plus-membership clause holds at RETURNING time.
- **Bad:** `boards.owner_id` becomes nullable in the app types; the
  transient null (between the profile delete's `SET NULL` and the
  handover in the same statement) never commits, but readers of the
  generated types see `string | null`.
- **Neutral:** a grant row has effect only while its person is a
  member of the workspace. The migration removes personal overrides and
  team seats that have no membership behind them.
- **Ruled out:** board-level membership outside the workspace
  (per-board guests), any access that outlives membership, and
  handover targets other than the workspace owner tier.

## Verification (how we'll know it's implemented)

- DB: `supabase/tests/26_workspace_owns_boards.test.sql` (50
  assertions) — the membership precondition against pointer, override
  and team seat; the mention fan-out; the backfill; the column guard
  (a client-set flag opens nothing); creator rights with an override;
  leave, removal, the owner handover and the owner-tier fallback;
  workspace deletion; re-join starting fresh; account deletion
  keeping the boards and handing them over in the same statement.
- Migration: `supabase/migrations/0112_workspace_owns_boards.sql`.
- App mirror: `filterInaccessible` in `src/server/notify.ts`.
