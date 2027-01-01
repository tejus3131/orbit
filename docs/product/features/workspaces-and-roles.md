# Feature: Workspaces and roles

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2027-01-01 · **Describes:** current · **Cards:** #76, #222, #234, #235
**Purpose:** The tenancy unit: who belongs, with what role, how people join, and what owners control.

## What it does (user's words)

"A workspace is my team's space. I create one, invite people by email or
link, and give them a role. Teams group people so I can grant board
access to a group at once. Owners decide who can create boards and which
email domains can be invited."

## Rules & limits

- **Roles** `owner` | `admin` | `member`, held on the member's person team
  (`teams.workspace_role`, `0142`). `workspace_members` is a read-only view
  of it; only database functions change a membership. Invites carry
  `admin` or `member`, never `owner`.
- **A role alone doesn't grant board access to members.** Board access
  is resolved by `user_board_access` (`0142`): for a workspace member, the
  first match wins — a grant to the person (a `view` grant beats an
  admin's role), having created the board, the owner/admin role, then a
  grant to one of their teams. See
  [boards-and-access](./boards-and-access.md).
- **Signup creates no workspace** (`handle_new_user`, `0023`). New users
  join what they were invited to, or create one.
- **Name:** 1–80 characters. **Slug:** `^[a-z0-9][a-z0-9-]{1,39}$`,
  unique (`0004`).
- **Owner-only:** rename, board-creation policy, invite-domain
  allowlist, delete (`renameWorkspace`, `updateBoardCreation`,
  `updateInviteDomains`, `deleteWorkspace` in `src/lib/workspaces/settings.ts`).
- **Owners and admins** change roles (not their own) and remove members
  (`updateMemberRole`, `removeMember`). Only owners grant or remove
  `owner`. Promoting someone to owner or admin strips their personal
  board overrides.
- **Leaving:** the last owner can't leave ("promote someone else first",
  `leaveWorkspace`).
- **Board-creation policy** (`workspaces.board_creation`, `0024`):
  `admins` | `team_admins` (default) | `everyone`.
- **Invite-domain allowlist** (`workspaces.invite_domains`, `0023`):
  empty means any address. Otherwise the invited email's domain must
  match. It's checked when the invite is **created** (web and MCP
  `invite_member`) and **re-checked at accept time**
  (`accept_workspace_invite`, `0099`) — narrowing the allowlist refuses
  invites already sent (`ORB_FORBIDDEN`).
- **Invites** (`workspace_invites`, `0004`): unique per (workspace,
  email), status `pending` → `accepted` | `revoked`, with a 32-hex token.
  An email goes out through Resend if configured, otherwise the UI shows
  a copyable accept link.
- **The invite page asks first** (#176): `/invite/<token>` names the
  inviter, workspace, role and signed-in address, and joins only on
  **Join workspace**. `previewInvite` returns those names only to the
  invited address on a live invite; otherwise the accept call explains
  the refusal.
- **Acceptance is bound and expires** (`0099`): only the invited address
  may accept — the signed-in email must match the invite's
  (case-insensitive; a mismatch shows the invited address masked, never
  in full) — and every invite carries a seven-day window
  (`expires_at`, from the invite, not from a later accept attempt).
  Past it the accept page shows the expired state and the row stays
  pending (`ORB_PRECONDITION`), so a **resend** revives it: the web
  Resend button and MCP `invite_member` both re-upsert the row with a
  fresh window (the link is unchanged). The People page marks expired
  invites. Only workspace owners and admins can write invite rows.
- **Delete guard** (`guard_workspace_delete`, latest in `0144`): refuses
  while other members remain or while any board holds work — a card or a
  chat message (`#268`). The bulk purge left the settings page with it:
  boards retire instead (nothing lost, revivable), and a workspace
  deletes only when its boards hold nothing a person made.
- **Person and everyone teams** (`0140`,
  [ADR-0031](../../decisions/0031-people-are-teams.md)): every membership
  is a seat in the person's own team of one, plus one in the workspace's
  `everyone` team. Both teams are hidden from team lists and can't be
  edited; content, access and history point at the person team.
- **Teams** (`0023`, `0025`): name 1–60 characters. Team role `admin` |
  `member`. Workspace owners/admins create teams, and team admins manage
  membership. A team with members can't be deleted
  (`guard_team_delete`), so it's **deactivated** (`deactivated_at`) and can
  be reinstated (`reinstateTeam`).

## Data

`workspaces`, `workspace_members`, `workspace_invites`, `teams`,
`team_members`, `board_access`, `workspace_counters` (card numbers).
Notifications of kind `invite`, `role_changed`, `team_added`,
`team_removed`, `workspace_purged` (kind check in `0071_review_backstops.sql`).

## Web surface

- The cards on Home (`src/components/home/Workspaces.tsx`) and the menu of the
  workspace's name on top of the left pane
  (`src/components/frame/WorkspaceMenu.tsx`, ADR-0060). The active workspace rides the `ob_ws` cookie (`switchWorkspace`).
- The workspace overview's boards list (`src/routes/w/[workspaceId]/index.tsx`): a skeleton owns
  the window before the boards stream answers; the "no boards in this
  workspace" message paints only once it has (a warm open may paint the
  cached list first, revalidating behind it — #234).
- The zero-workspace state (`CreateWorkspaceCard`, on `src/routes/home/index.tsx`): a new account's whole first run. One form
  creates the workspace (`createWorkspace` writes `ob_ws` server-side)
  and lands on its page with no reload — the `workspaces` and
  `boards` queries revalidate on the spot. A failed create shows the
  error and keeps the typed name; the submit shows its pending state
  and can't be double-sent (#235, held by the J7 journeys).
- `/w/[workspaceId]/people`: tabs for Members (roles, teams, remove from
  the row menu), Teams (create, deactivate, reinstate) and Invites
  (admins: copy, resend, revoke). `?tab=` keeps the tab across back and
  refresh. **Invite people** takes several addresses at once.
- `/w/[workspaceId]/settings`: name, board-creation policy, invite
  domains, retired boards (Revive, `#268`), leave (not owners) and delete
  (owners, confirmed by typing the name). Members who aren't owners read the
  settings, with a note that only owners change them.
- `/t/[teamId]`: a team page.
- `/invite/[token]`: accept an invite after sign-in.
- Signed-out visits to `/w/…` redirect to sign-in and come back
  (`src/server/auth-guard.ts`, #105).
- Live: the `workspace:<id>` topic folds member, invite, team, and
  access changes into the roster (`src/lib/workspaces/rt-detail.ts`). The personal topic's membership notice (`src/lib/rt/user-watch.ts`) tells every page when
  you're removed or your role changes.

## MCP surface

`list_workspaces`, `create_workspace` (account bucket);
`list_workspace_members`, `get_user`, `invite_member`,
`list_pending_invites`, `list_teams`, `create_team`, `update_team`,
`add_team_member`, `remove_team_member`; and since `0153`
`update_member_role`, `revoke_invite`, `update_workspace`,
`deactivate_team`, `reinstate_team`, `set_team_member_role`. Permission
groups in `src/lib/mcp-permissions.ts`: `people` and `teams` (every write
needs admin) and `settings` (owner). Each `0153` ability is its own tick,
off on connections made before it. Left to the web on purpose: removing
people, leaving or deleting a workspace, deleting the account.

## Network & failure behaviour

Member and role changes relay to other open pages on `ws-relay-<id>`
(`src/lib/workspace-ops.ts`) and are confirmed by the workspace topic's fold.
Unconfirmed predictions revert. Server-side role checks throw readable
errors (`friendlyError`); domain failures raise the error catalogue
(`orb_raise`, `0097` — accept refusals carry `ORB_FORBIDDEN` /
`ORB_PRECONDITION`, `0099`). In production any other error shows as a
generic server error, because unmarked server-fn errors are sanitised.

> **Offline target ([ADR-0022](../../decisions/0022-offline-model.md)):**
> Invites (create, resend, revoke) and accepting an invite, role and
> membership changes (including leaving), team changes, and the
> board-creation policy and invite-domain allowlist will be disabled
> with the reason shown — access changes and invites are never queued.
> Deleting the workspace removes every member's access and isn't
> classified by the matrix yet; it must not be queued without a new
> decision. MCP workspace tools are online-only.

## Telemetry

`teammate_invited` (`channel: email | link`) from the members page.
`invite_accepted` fires on the invite page once the join lands
(`src/routes/invite/[token].tsx`): `board_id` and `channel` are null
(invites are workspace-scoped; the send channel is the inviter's
fact), and `days_since_invite` comes from the invite row server-side.

## Known gaps

- **Ownership transfer has no single action.** There can be several
  owners. Only an owner grants or removes `owner` and the last owner can't
  be demoted. A transfer is two steps: promote, then have the new owner
  demote you.
- A connection made before per-workspace permissions cannot use a workspace it creates
  ([ADR-0021](../../decisions/0021-created-workspace-joins-connection-scope.md)); others can.
