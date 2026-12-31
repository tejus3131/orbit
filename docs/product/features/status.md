# Feature: Status and presence

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-13 · **Describes:** current · **Cards:** n/a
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
  the account in `status_settings`. Leaving a workspace takes the status
  off that seat; joining or rejoining copies the current one.
- **Emoji and text go together** (0169). Without both there is no status; do not
  disturb works on its own.
- **From and until a chosen time** (0170). One status can wait in
  `status_settings.scheduled`; the status of now stays until
  `start_scheduled_statuses()` (pg_cron, every minute) puts it on.
- **To pick again** (0169): the last five used, and up to 20 saved ones, each with
  how long it lasts. Saving one more is refused with a message.
- **Visibility:** any signed-in member can read the person teams of
  their workspaces, so the status shows in hover cards and on profiles.
  Settings, saved, recent and waiting statuses are readable by their owner
  only (0170).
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

`teams` (status columns on person teams), `status_settings`. Presence is ephemeral (a realtime channel only).

## Web surface

The user menu shows your status and opens the status dialog
(`components/status/StatusDialog.tsx`): one field for
emoji and text. Empty, it lists recent and saved statuses and a few suggestions;
picking one fills the field. Filled, it offers a duration (30 minutes to this
week, never, or a start and an end), do not disturb and Save for later. A waiting
status shows below, with a way to cancel it. The status shows on
`/p/[personId]` (`src/lib/profile-view.ts`), the hover card
(`components/hover/HoverCard.tsx`), and mention chips. Viewer avatars and drag
ghosts on the board.

## MCP surface

`set_status` (`emoji` ≤ 4 with `label` ≤ 60, `dnd`, `minutes` or
`clear_at`, `starts_at`, `cancel_scheduled`), in the account bucket
(`profile.update`). `set_work_hours`, `save_status_preset` and
`delete_status_preset` are a tick of their own (`profile.hours`, `0153`).
`get_me` / `get_user` return profile data.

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

- Work hours use the **browser's** clock and timezone. Server-side push
  ignores work hours: only DND gates push.
