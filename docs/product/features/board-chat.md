# Feature: Board chat

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-02 · **Describes:** current · **Cards:** #173, #118, #230
**Purpose:** A conversation attached to each board, for people and agents: posting, editing, deleting with tombstones, unread state, and notification levels.

## What it does (user's words)

"Every board has a chat beside it. My team and our agents talk about the
work there. I can mention people, link cards, edit my own messages, and
see when a message was deleted and by whom. A dot tells me there's
something new, and that holds across my devices. I choose how noisy each
board's chat is for me."

## Rules & limits

- **Post:** needs **`edit`** on the board (`board_messages_insert`,
  `0023`). Viewers read but can't post.
- **Body** 1–4,000 characters (`0023` check; `postBoardMessage`,
  `src/lib/boards/chat.ts`; over-limit bodies are refused on both surfaces,
  never cut — #225).
- **Order:** a per-board monotonic `seq` allocated by `allocate_chat_seq`
  under a row lock, so send order equals stored order, even for agent
  bursts (`0035_chat_sequence.sql`).
- **Edit:** the author only (`board_messages_update`, `0057`). Edited
  messages show a marker (`edited_at`).
- **Delete:** the author; workspace owners/admins; team admins on boards
  one of their teams can edit (`delete_board_message` RPC, `0057`). A
  delete is a **tombstone**, not a vanishing row: `deleted_at`,
  `deleted_by`, and `deleted_as` (`author` | `owner` | `admin` |
  `team_admin`) are kept, and the body is blanked on read.
- **Unread:** server-side read receipts per user and scope
  (`get_chat_seen` / `mark_chat_seen`, which only move forward, `0056`).
  `localStorage` is an instant cache seeded from the server
  (`src/lib/board-chat-seen.ts`).
- **Notification level** per user per board chat (`chat_prefs`, `0024`):
  `all` | `mentions_team` (default) | `direct` | `none`. `all` also files
  every message as a quiet `chat` notification (no toast, no push).
  Mentions are loud at every level except `none`.
- **Open-scope suppression:** while the chat panel is open, mentions in
  it don't toast, chime, or push. They're marked read
  (`openBoardChat`, `src/lib/open-scopes.ts`).
- Board backlinks post here automatically (see
  [mentions](./mentions-and-access-requests.md)).

## Data

`board_messages` (`board_id`, `user_id`, `body`, `seq`, `client_op`,
`edited_at`, `deleted_*`, `agent`), `chat_seq`, `chat_seen`,
`chat_prefs`. `agent` is stamped by the provenance trigger for MCP posts.

## Web surface

The **Chat** tab of the board's side panel (`BoardChat.tsx`). Deep link
`?chat=1`. Notification level menu (`ChatPrefMenu.tsx`). The unread dot
on the chat button. The panel reads the board topic's `chat` slice (the
latest 100 messages, `boardChatSnapshot`). It doesn't open its own
channel.

## MCP surface

`post_board_message`, `edit_board_message`, `delete_board_message`,
`list_board_messages` (paginated, by `seq`). Permission group `chat`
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

`chat_message_sent` (`board_id`, length bucket), fired when the echo
retires. `board-chat-open` perf mark → `panel_open`.

## Known gaps

- **Composer polish** (#173): see the card for the open composer issues.
- **MCP-posted messages notify mentioned users without chat levels,
  `@all`, or push** (the SQL path, `0044` / `0085`).
- **The web shows only the latest 100 messages.** `boardChatSnapshot`
  limits to 100, and `BoardChat.tsx` has no scroll-back. Full history is
  reachable only through MCP `list_board_messages`.
- No per-panel error boundary yet (#118).
