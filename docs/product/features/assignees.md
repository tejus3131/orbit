# Feature: Assignees

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-08 · **Describes:** current · **Cards:** n/a
**Purpose:** Who is responsible for a card: several people or teams per card, with a notification when you're assigned.

## What it does (user's words)

"I assign one or more people to a card. They get a notification, the
card shows their avatars, and I can filter search to someone's cards or
to unassigned ones."

## Rules & limits

- **Multiple assignees** per card (`card_assignees`, `0018`). This
  replaced the single `assignee_id` column.
- **Who can assign:** `edit` on the card's board (`card_assignees_insert`
  / `_delete`, `0018`). Viewers see assignees but can't change them.
- **Who can be assigned:** a team of the card's workspace: a person's
  own team or a group (`0141`, ADR-0031). Assigning a group notifies
  every seat in it, and a person's search filter includes their groups'
  cards. The web picker offers people only for now. The assignee does not
  need access to the board.
- **Replacement semantics:** web (`updateCard`) and MCP (`update_card`)
  both take the **full set**. Only newly added people are notified
  (kind `assignment`).
- Assignment changes are logged on the card's timeline with `{id, name}`
  snapshots (`updateCard`).
- Card followers for chat-notification purposes are the creator plus
  the assignees (`notify.ts`).

## Data

`card_assignees (card_id, team_id, assigned_at)`, notifications kind
`assignment`, `events` (assigned / unassigned).

## Web surface

The assignee picker in the card drawer. Avatars on card faces. Search
facets: assignee (multi), "unassigned" (`searchCards`).

## MCP surface

`update_card` with `assignees: [team id…]`. A person's team id is the
`person_id` from `list_workspace_members`; groups come from
`list_teams`.

## Network & failure behaviour

Part of the optimistic `update-card` op. Realtime `card_assignees` rows
fold directly (`card-assignee-set`) with no card fetch. The
`card_assignees` binding is **unfiltered** (the table has no `board_id`),
so every board viewer's stream receives every assignment change.

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> Assigning and unassigning are unavailable offline.

## Telemetry

None.

## Known gaps

- **You can assign someone who can't see the board.** They get no
  notification. Self-assignment doesn't notify.
- Delete-then-insert replacement isn't atomic (audit A-34).
