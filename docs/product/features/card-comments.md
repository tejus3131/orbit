# Feature: Card comments

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-07 · **Describes:** current · **Cards:** #144, #118, #230
**Purpose:** The conversation on a single card: posting (viewers included), editing, deleting with tombstones, counts, and notification levels.

## What it does (user's words)

"Each card has its own thread. Anyone who can see the board can comment,
viewers included. The card shows how many comments it has and whether
there are new ones. I can edit my comments, and deletions leave a
visible trace."

## Rules & limits

- **Post:** **any** access to the board, so `view` counts
  (`comments_insert_member`, `0004_workspaces.sql`). This is the one
  write a viewer can make.
- **Body:** 1–4,000 characters — the `0001` column check, one cap on
  both surfaces (#225): the web refuses over-limit bodies
  (`addComment`/`editComment`, `src/lib/boards/comments.ts`), and MCP's
  `add_comment`/`edit_comment` schema carries the same 4,000, enforced
  at the edge-function boundary (`ORB_VALIDATION` — never a silent cut).
- **Order:** a per-card monotonic `seq` (`0035_chat_sequence.sql`).
- **Edit:** the author only, while they still have access to the board
  (`comments_update`, `0057`).
- **Delete:** a tombstone, with the same role rules as board chat:
  author, workspace owner/admin, or team admin
  (`delete_comment` RPC, `0057`). The body is blanked on read, and
  `deleted_by` / `deleted_as` stay.
- **Counts:** `card_counters.comment_count` / `last_comment_at`,
  maintained by trigger and counting only live (non-tombstoned)
  comments (`0074_card_counters.sql`). They drive the unread badge on
  card faces.
- **Notification level** per user per card (`chat_prefs` with
  `scope_type = 'card'`, `0024`). Card **followers** (the creator and
  the assignees) default to `all`, everyone else to `mentions_team`
  (`chatLevelFor` / `notifyChatActivity`, `src/server/notify.ts`).
- While the card drawer is open, its comments don't toast or push
  (`openCardScope`, `src/lib/open-scopes.ts`).
- Mentions and card/board backlinks work as in chat (the mentions spec).

## Data

`card_comments` (`card_id`, `user_id`, `body`, `seq`, `client_op`,
`edited_at`, `deleted_*`, `agent`), `card_counters`, `chat_seq`,
`chat_prefs`. Notification kinds `comment`, `mention`, `chat`.

## Web surface

The comments section of the card drawer (`CardDrawer.tsx`, its own
`commentsEngine`). It shows the latest 30 per card from the board
topic's `commentPages` digest (the v2 board topic's hub, `src/lib/rt/board-topic.ts`).
Agent-made comments carry an agent badge.

## MCP surface

`add_comment`, `edit_comment`, `delete_comment`, `list_comments`
(paginated by `seq`). Permission group `chat` (the same group as board
chat).

## Network & failure behaviour

Optimistic. The author's row appears instantly (`comment-created` op in
`src/lib/board-ops.ts`). It's relayed to peers, who also bump the card's
count, and retires on the echo. A freshly posted comment keeps its
provisional client id only until the durable echo; an edit or delete
inside that window queues behind the create and sends the durable id,
and the guarded row swaps to its durable identity in place
(`mergeChatRows`, `src/lib/chat-rows.ts`) — no reload, no duplicate
(#230). Comment changes re-read only the touched card's page (no board
re-snapshot). Offline, comments can be read but not posted, edited or
deleted ([ADR-0026](../../decisions/0026-offline-is-read-only.md)). A missing or
inaccessible comment answers a typed `NotFoundError`
(`src/lib/not-found.ts`), not a sanitized 500.

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> Saved comments are readable; posting, editing and deleting are
> unavailable, and the composer says why. MCP comment tools are
> online-only.

## Telemetry

`comment_created` is in the playbook taxonomy but not in code. The
`card-comments-open` perf mark → `panel_open`.

## Known gaps

- **MCP comments notify without chat levels, `@all`, or push** (the SQL
  path).
- The drawer shows the latest 30 comments per card. Check scroll-back
  before claiming full history on the web.
- The `card_comments` realtime binding is unfiltered (no `board_id`
  column), so every board stream receives every comment change.
- No per-panel error boundary (#118).
