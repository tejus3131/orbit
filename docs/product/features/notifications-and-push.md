# Feature: Notifications and push

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2027-01-01 · **Describes:** current · **Cards:** #106, #140, #232
**Purpose:** The inbox, in-app toasts, and web push: what notifies whom, how loudly, and how it's silenced.

## What it does (user's words)

"When I'm mentioned, assigned, asked for access, or added to a team, I
get a notification: a toast with a chime if I'm in the app, a push on my
phone or desktop if I allowed it, and a row in my bell. Clicking it takes
me to the exact card or message. Do-not-disturb and work hours keep it
quiet, and each chat can be set to as loud or quiet as I like."

## Rules & limits

- **Kinds** (the event's, `events_notice_kind`, `0143`):
  `mention`, `reply`, `assignment`, `comment`, `access_request`,
  `access_provided`, `access_denied`, `access_granted`,
  `access_revoked`, `role_changed`, `chat`, `team_added`,
  `team_removed`, `workspace_purged`, `invite`, `waiting` (`0161`),
  `finished` (`0167`), `message` (`0185`).
- **Private:** each row belongs to one account (`account_id`) and points
  at the event that caused it. Team mentions fan out to one row per
  member, all on one event. Losing a board hides what was said about it;
  "your access was removed" and "your request was denied" stay readable.
- **A reply** (`0177`) tells the author of the answered message, or the person
  behind the agent that wrote it. One row: being named as well makes it the
  `mention`. It is as loud as a mention and stops at the same settings, and it
  opens the answer itself.
- **Who gets mention rows:** only people who can see the board (see the
  mentions spec). Assignment rows aren't access-filtered (see the
  assignees spec).
- **Your own agent counts as someone else** (`0151`): a writer leaves
  out the person acting, unless their agent is acting (`untold_actor`).
  So an agent's comment, mention or assignment reaches the person it
  works for, by the same rules and levels as a teammate's, and reads
  "Your agent …". **Settings → Notifications → Your agents** turns it off
  (`status_settings.agent_notices`, on by default). A card that waits for a
  person is told either way (`0166`): an agent would wait for ever.
- **A card that waits** (`0161`): when a card starts to need a person, or an
  agent asks another question on it, whoever is on the card and the person
  the agent works for are told, if they can see the board. One unread row per
  card, saying the newest question. When the card no longer waits, the row is
  read for everyone. It is as loud as a mention: toast, sound and push.
- **Finished work** (`0167`): `finish_card` tells the person the agent works for
  and whoever is on the card, once, in place of the notice about its comment.
  Bell only: no toast, sound or push. `blocked` is a card that waits instead.
- **Messages** (`0185`, [ADR-0057](../../decisions/0057-every-notification-goes-one-way.md)):
  a direct message, and a channel somebody set to "Every message", tell you
  like a mention does. Each conversation has one such row, the newest message;
  messages that name you keep their own. Being named in an open channel reaches
  you before you have joined it. An edited message changes its row, a deleted
  one removes it.
- **Loudness** (`isQuietRow`, `src/lib/notification-place.ts`):
  - everything is in the one list, with a toast, a chime and a push
  - without a sound: finished work, and what an agent writes on a card you
    follow
  - level `none`: nothing
- **Silencing:**
  - **DND** (`teams.status_dnd` on person teams, honouring `status_clear_at`) suppresses toasts
    in the browser (`NotificationFeed.tsx` → `dndActive`) **and** push
    on the server (`src/server/push.ts` skips DND users). Rows still
    land in the bell (`0030`).
  - **Work hours** narrow toasts to direct mentions outside the window
    and direct messages (`insideWorkHours`, `src/lib/status.ts`). Pushes ignore
    them: the server does not know the person's time zone.
  - **Open scope:** a mention in a chat or card you're looking at is
    marked read instead of toasted (`src/lib/open-scopes.ts`), if the tab is
    in front.
- **Push:** Web Push with VAPID, signed in the Worker
  (`src/server/push.ts`). One subscription row per browser
  (`push_subscriptions`, `0022`). Endpoints that answer 404/410 are
  deleted. It's only on if `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` are
  set (`env.ts`). Without them, notifications are in-app only.
- **No push while Orbit is in front of you**, on any device (`0189`): the page says it
  there. A page tells the server every 12 seconds while it is visible, has the focus and
  was touched in the last three minutes (`src/lib/in-front.ts`), and takes it back when
  you leave. Without a word it lapses after 20 seconds (`0190`). What was held back is
  looked at again after 21: if you have left and not read it, the push comes after all
  (`pushIfMissed`, `src/server/push.ts`).
- **What a push says** (`payloadFor`, `src/server/notify.ts`): who and where in
  the title, what was said as plain words below, and the sender's picture. The
  service worker draws the picture, or the initials, as a round icon; iPhones
  always show the app's own. One line on the lock screen per conversation, card
  or board: a new one takes its place and sounds again. What is read here leaves
  the lock screen (`clearShown`).
- **Said once:** with Orbit in front the toast says it and the worker stays
  quiet, except in Safari, which takes the permission away from a silent push.
  Behind another tab the push says it and the page stays quiet. A page in sight
  beside the window you work in is not in front (`src/lib/open-scopes.ts`): the push says
  it, the page shows it too, and nothing is marked as read.
- **An iPhone or iPad** gives push only to an app on the Home Screen.
  **Settings → Notifications → This device** says so, and sends a test.
- **Push for what agents do** (`0162`): an agent writes through the MCP
  function, which holds no push key. Its loud notices to people with a
  subscribed device wait in `agent_pushes`; after each agent call the Worker
  passes on (`src/server/mcp-proxy.ts`) it takes them (`take_agent_pushes`) and
  pushes them. Each is taken once; one read meanwhile or older than ten minutes
  is dropped. An agent that calls the function's own address, past the Worker,
  is pushed with the next call that does pass.
- Bodies are excerpts of up to 200 characters (the SQL write path).
- **Write scope (`0113`, card #223):** notifications are written by
  database functions only. Each writer is SECURITY DEFINER with a
  fixed `search_path`, pins the actor to `auth.uid()`, and derives
  the recipients, the click target and the excerpt from the row that
  caused the note — a comment (`notify_comment_mentions`), a board
  message (`notify_board_message_mentions`), a card description
  (`notify_card_description_mentions`), the card's assignees
  (`notify_new_assignees`), an access ask (`notify_access_requests`),
  an access grant (`notify_access_grants`), and the member, role,
  board-access and invite ops. All of them insert through `notify()`
  (`0143`), which records the event and its rows together.
  `authenticated` and `anon` hold no INSERT on the table.

## Data

`notifications` (`account_id`, `event_id`, `seen_at`, `created_at`);
everything shown comes from the event (`events`: kind, board, card, actor,
subject team, body and link in `detail`, `agent`). `push_subscriptions`, `pages_in_front`, `channel_state`, `teams` (person-status columns), `status_settings`.

## Web surface

- **Unread shows where Orbit is only an icon** (`src/lib/unread-mark.ts`): the
  browser tab's icon gets a blue dot, and the installed app its count where the
  system draws one. Both go when everything is read or the person signs out.
- **The notification and install cards stay away from the consent page**
  (`quiet` on `PushSetup`): on a phone they covered its Allow button.
- The bell (`NotificationBell.tsx`) opens the inbox as a panel on the right
  (`src/components/inbox/`): one list by day, **All · Unread**, a kind filter,
  and one item per conversation, card or board: the sender's picture, who and
  where, and what was said. One press opens exactly that and reads it; the dot
  marks it read where it is. Requests and invites are answered on the item.
  Back closes the panel, and what was opened takes its place in history
  (`src/lib/nav/glance.ts`). `↑` `↓` move between items.
  The 50 most recent rows are
  live through the personal `user:<uid>` topic (`src/lib/notifications-rt.ts`;
  the v1 producer was removed by #296). Deletes arrive live too — the table runs
  REPLICA IDENTITY FULL (`0091`), so a resolved access request leaves
  every admin's bell in-session, no reload (#232).
- Invite rows show their durable state (#140): the stream also binds
  `workspace_invites` (filtered by the invitee's email) and resolves
  each invite row's live status from it, so an accept away from this
  device — the email's accept link, another tab — flips an open panel
  to "Accepted ✓" without a refresh. Declines stay local (Deny only
  declines the notification).
- Toasts with a WebAudio chime (`NotificationFeed.tsx`), mounted
  app-wide when signed in.
- The push permission chip, offered once (`PushSetup.tsx`). A renewal
  failure — key-rotation re-subscribe or the server save — shows a
  notice in the chip's spot until a later sync succeeds (#225). Push
  clicks focus or open the app at the row's link (`notificationclick` →
  `orbit-navigate`, `src/sw.ts`).
- Opening a board or card marks its notifications seen
  (`markBoardNotificationsSeen` / `markCardNotificationsSeen`).
- Notifications prefetch their target board, chat, or card into the
  cache (`src/lib/prefetch.ts`).

## MCP surface

`get_updates` is the agent's own inbox (`0167`, ADR-0040): what others did on
cards this connection acted on in the last 30 days, mentions of its person and
new assignments. `events.connection_id` says which connection acted;
`connection_reads` keeps how far each has read. It never touches the bell.

`list_notifications` (`filter: all | unread | read`, paginated),
`mark_notification_read`, `mark_notification_unread`,
`mark_all_notifications_read`. These are in the account bucket
(`notifications` in `ACCOUNT_ENTITIES`, `src/lib/mcp-permissions.ts`).

## Network & failure behaviour

Notification writes are best effort: logged, never thrown, and never
able to fail the action that caused them. Rows land with the write
itself (the op's definer writer inserts them in the same transaction,
`0113`);
the web-push fan-out (`pushNotifications`) is the best-effort part.
A push
failure is per-recipient (`Promise.allSettled`). Offline, the bell shows
the cached inbox, and new rows arrive on reconnect.

> **Offline target ([ADR-0022](../../decisions/0022-offline-model.md)):**
> No action of this feature is classified by the capability matrix or the
> ADR yet; it will gain offline classes when they are extended.

## Telemetry

`notification_clicked` fires on a toast click and a bell row click
(`kind` is the row's kind, `ms_since_created` the wait since it was
minted). An OS-level push click isn't counted: the service worker
hands the page a URL only.

## Known gaps

- **Account-only MCP connections see no notifications.** Since the
  #106 fix (`0089`), a connection holding only the account bucket has
  an empty workspace scope, which matches no workspace. Its
  `list_notifications` returns nothing tied to a board, and board-less
  rows (invites, team changes) are excluded too, the same as for a
  workspace-scoped connection.
- **Stale push rows prune only on 404/410.** VAPID rotation itself is
  handled (#225): `PushSetup.tsx` compares the subscription's
  `applicationServerKey` against the current public key
  (`src/lib/push-key.ts`) and unsubscribes + re-subscribes on a
  mismatch — but the replaced subscription's row sits in
  `push_subscriptions` until a send to its dead endpoint answers
  404/410.
- No retention or cleanup for old notification rows.
- The inbox shows 50 rows. Older ones are reachable through MCP paging
  only.
