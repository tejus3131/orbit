# Feature: Status and presence

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-01 · **Describes:** current · **Cards:** n/a
**Purpose:** A Slack-style personal status (emoji, text, expiry, do-not-disturb, work hours) and live presence on boards.

## What it does (user's words)

"I set a status like 🌴 'Off until Monday' that clears itself, turn on
do-not-disturb, or set work hours so I'm only pinged for direct mentions
after hours. On a board I can see who else is looking, and watch a card
move while someone drags it."

## Rules & limits

- **Status** (0145): the current status (`emoji`, `label`, `clear_at`
  expiry, `dnd`) lives on the **person team** — one row per workspace
  you belong to, all wearing the same status; presets and work hours
  (`work_start` / `work_end` / `workdays`, default Mon–Fri) stay with
  the account in `status_settings`.
- **Visibility:** any signed-in member can read the person teams of
  their workspaces, so the status shows in hover cards and on profiles.
  Settings are readable signed-in (`status_settings_select_auth`).
  Only you can write: the status through `set_my_status` (the one
  writer — the web op and the MCP tool both call it), settings through
  your own-row policies.
- **Expiry:** a status past `clear_at` is treated as cleared
  (`isActive`, `src/lib/status.ts`).
- **DND** silences toasts, the chime, and push while it's active. Rows
  still arrive in the bell (`0030`; `NotificationFeed.tsx`;
  `src/server/push.ts`).
- **Work hours** limit toasts to direct mentions outside the window,
  evaluated in the browser's local time (`insideWorkHours`).
- **Presence** (`src/lib/presence.ts`): per-board Supabase Realtime
  presence plus broadcast on `presence-board-<id>`, browser to browser.
  It shows who's viewing and live drag ghosts, and also carries the
  board-op relay. Nothing is written to the database.

## Data

`user_status`. Presence is ephemeral (a realtime channel only).

## Web surface

Status editor and presets in the user menu (`UserMenu.tsx`: "🔕
notifications silenced" while DND is on). The status shows on
`/u/[userId]` (`src/lib/profile-view.ts`), hover cards
(`DetailHoverCard.tsx`), and mention chips. Viewer avatars and drag
ghosts on the board.

## MCP surface

`set_status` (`emoji` ≤ 4, `label` ≤ 60, `dnd`), in the account bucket
(`profile.update`). `get_me` / `get_user` return profile data.

## Network & failure behaviour

Status writes are direct server calls (`setStatus`) with no outbox.
Presence reconnects with the realtime socket. If the browser client
isn't configured (`VITE_SUPABASE_*` absent), presence is off and nothing
breaks.

> **Offline target ([ADR-0022](../../decisions/0022-offline-model.md)):**
> No action of this feature is classified by the capability matrix or the
> ADR yet; it will gain offline classes when they are extended.

## Telemetry

None.

## Known gaps

- **MCP `set_status` doesn't touch `clear_at`.** The upsert updates
  emoji, label, and dnd but keeps the old expiry. An agent setting a
  status after an earlier one expired produces a status that's already
  expired and won't show. Verify, then decide: clear `clear_at`, or
  accept it as a parameter.
- Work hours use the **browser's** clock and timezone. Server-side push
  ignores work hours: only DND gates push.
- Status is visible to every signed-in user, including people in other
  workspaces. This is deliberate per `0030`, but worth stating in the
  privacy copy.
