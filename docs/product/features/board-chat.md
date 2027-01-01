# Feature: Board chat

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-08 · **Describes:** current · **Cards:** #173, #118, #230
**Purpose:** A conversation attached to each board, for people and agents: posting, editing, deleting with tombstones, unread state, and notification levels.

## What it does (user's words)

"Every board has a chat beside it. My team and our agents talk about the
work there. I can mention people, link cards, edit my own messages, and
see when a message was deleted and by whom. A dot tells me there's
something new, and that holds across my devices. I choose how noisy each
board's chat is for me."

## Rules & limits

- **Post:** needs **`edit`** on the board. Viewers read but can't post.
  Every message, from the app or an agent, is sent by `post_message`
  (`0144`); no client inserts one itself.
- **Body** 1–4,000 characters (`0023` check; `postBoardMessage`,
  `src/lib/boards/chat.ts`; over-limit bodies are refused on both surfaces,
  never cut — #225).
- **Order:** a per-channel monotonic `seq` (`channels.last_seq`), taken
  inside the send, so send order equals stored order, even for agent
  bursts.
- **Edit:** the author only, and only the words (`0144`). Edited
  messages show a marker (`edited_at`).
- **Delete:** the author; workspace owners/admins; team admins on boards
  one of their teams can edit (`delete_board_message` RPC, `0057`). A
  delete is a **tombstone**, not a vanishing row: `deleted_at`,
  `deleted_by`, and `deleted_as` (`author` | `owner` | `admin` |
  `team_admin`) are kept, and the body is blanked on read.
- **Answer:** `messages.reply_to` names the message it answers, in the same
  chat only (`set_message_place`, `0177`). The answer shows its author and one
  line of its text as they are now; a deleted one shows no text
  (`src/lib/quote.ts`, [ADR-0051](../../decisions/0051-answers-quote-and-links-name.md)).
  A press on it goes there, loading older pages when needed. Its author gets a
  `reply` notification.
- **Web links:** the first two in a message show the site and title of their page
  (`src/components/board/LinkPreviews.tsx`, [ADR-0052](../../decisions/0052-links-show-where-they-lead.md)).
- **Files:** pick, paste or drop images, PDFs, video and audio, at most five a
  message. Stored as `[name](file:<id>)` (`src/lib/files.ts`, `0178`,
  [ADR-0053](../../decisions/0053-files-are-written-like-mentions.md)).
  Each opens large in a window with "Copy link" and "Download"; a browser that
  draws no PDFs offers a tab instead (`src/components/files/FileLarge.tsx`). The
  link is `/f/<id>` and works for whoever can read the message.
- **Editing** takes files out and adds others (`MessageEdit.tsx`). One taken out
  is deleted from storage once the change is saved.
- **Unread:** the read position is a message number per person and
  channel (`channel_state.last_read_seq`), which only moves forward.
  The screens still speak in times (`get_chat_seen` / `mark_chat_seen`);
  `localStorage` is an instant cache seeded from the server
  (`src/lib/board-chat-seen.ts`).
- **Notification level** per user per board chat (`channel_state.level`):
  `all` | `mentions_team` (default) | `direct` | `none`. `all` also files
  every message as a quiet `chat` notification (no toast, no push).
  Mentions are loud at every level except `none`.
- **Open-scope suppression:** while the chat panel is open, mentions in
  it don't toast, chime, or push. They're marked read
  (`openBoardChat`, `src/lib/open-scopes.ts`).
- Board backlinks post here automatically (see
  [mentions](./mentions-and-access-requests.md)).

## Data

The board's channel (`channels`, kind `board`) holds `messages`
(`author` is a person team; `body`, `seq`, `client_op`, `edited_at`,
`deleted_*`, `agent`, `connection_name`). `channel_state` keeps each person's level and read
position. One function, `user_channel_access`, answers what a person may
do ([ADR-0032](../../decisions/0032-every-conversation-is-a-channel.md)). Channels and direct
messages use the same tables; only their database part exists so far
([ADR-0054](../../decisions/0054-private-talk-is-closed-in-one-place.md)).

## Web surface

The **Chat** tab of the board's side panel (`BoardChat.tsx`). Deep link
`?chat=1`; `?chat=<message>` lands on one message. **Reply**, **Copy link**, edit
and delete are in one bar on the row (`message-reply.tsx`), a menu on touch
screens. Notification level menu (`ChatPrefMenu.tsx`). The unread dot
on the chat button. The panel reads the board topic's `chat` slice (the
latest 100 messages, `boardChatSnapshot`). It doesn't open its own
channel.

## MCP surface

`post_board_message`, `edit_board_message`, `delete_board_message`,
`list_board_messages` (paginated by `seq`, `order` from either end, with
author names and `reply_to`), `set_chat_level` (what notifies you). Permission group `chat`
(post, edit own, delete own).

## Network & failure behaviour

Posting is optimistic through the chat engine (`BoardChat.tsx` →
`engine.mutate`). The row appears instantly and retires when the echo
matches its `client_op`. A freshly posted row keeps its provisional
client id only until the durable echo; an edit or delete inside that
window queues behind the create and sends the durable id, and the
guarded row swaps to its durable identity in place (`mergeChatRows`,
`src/lib/chat-rows.ts`) — no reload, no duplicate (#230). A failure shows
Retry. A post already being sent when the connection drops stays queued
on the device and is sent on reconnect. A
missing or inaccessible message answers a typed `NotFoundError`
(`src/lib/not-found.ts`), not a sanitized 500.

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> Saved messages are readable; posting, editing and deleting are
> unavailable, and the composer says why. MCP chat tools are online-only.

## Telemetry

`chat_message_sent` (`board_id`, length bucket, whether it is a reply, how
many files), fired when the echo
retires. `board-chat-open` perf mark → `panel_open`.

## Known gaps

- **Composer polish** (#173): see the card for the open composer issues.
- **The web shows only the latest 100 messages.** `boardChatSnapshot`
  limits to 100, and `BoardChat.tsx` has no scroll-back. Full history is
  reachable only through MCP `list_board_messages`.
- No per-panel error boundary yet (#118).
