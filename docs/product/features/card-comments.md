# Feature: Card comments

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2027-01-01 · **Describes:** current · **Cards:** #144, #118, #230
**Purpose:** The conversation on a single card: posting (viewers included), editing, deleting with tombstones, counts, and notification levels.

## What it does (user's words)

"Each card has its own thread. Anyone who can see the board can comment,
viewers included. The card shows how many comments it has and whether
there are new ones. I can edit my comments, and deletions leave a
visible trace."

## Rules & limits

- **Post:** **any** access to the board, so `view` counts
  (`post_message`, `0144`). This is the one write a viewer can make.
- **Body:** 1–4,000 characters — the `0001` column check, one cap on
  both surfaces (#225): the web refuses over-limit bodies
  (`addComment`/`editComment`, `src/lib/boards/comments.ts`), and MCP's
  `add_comment`/`edit_comment` schema carries the same 4,000, enforced
  at the edge-function boundary (`ORB_VALIDATION` — never a silent cut).
- **Order:** a per-channel monotonic `seq` (`channels.last_seq`).
- **Edit:** the author only, while they still have access to the board,
  and only the words (`0144`).
- **Delete:** a tombstone, with the same role rules as board chat:
  author, workspace owner/admin, or team admin
  (`delete_comment` RPC, `0057`). The body is blanked on read, and
  `deleted_by` / `deleted_as` stay.
- **Answer, link, files and web previews:** as in [board chat](./board-chat.md), within the
  comments of one card.
- **Counts:** `card_counters.comment_count` / `last_comment_at`,
  maintained by trigger and counting only live (non-tombstoned)
  comments (`0074_card_counters.sql`). They drive the unread badge on
  card faces.
- **Notification level** per user per card (`channel_state.level`).
  Card **followers** (the creator, the assignees and anyone who has
  commented) default to `all`, everyone else to `mentions_team`
  (`notify_comment_mentions`).
- While the card drawer is open, its comments don't toast or push
  (`openCardScope`, `src/lib/open-scopes.ts`).
- Mentions and card/board backlinks work as in chat (the mentions spec).

## Data

The card's channel (`channels`, kind `card`) holds `messages` (`author`
is a person team; `body`, `seq`, `client_op`, `edited_at`, `deleted_*`,
`agent`, `connection_name`). `channel_state` keeps each person's level. `card_counters` holds
the counts. Notification kinds `comment`, `mention`, `reply`, `chat`.

## Web surface

The comments section of the card drawer (`CardDrawer.tsx`, its own
`commentsEngine`). It starts with the latest 30 and loads older ones on request; live changes come from the board topic's `commentPages` digest (the v2 board topic's hub, `src/lib/rt/board-topic.ts`).
Agent-made comments carry an agent badge with the connection's name, as it
was when the comment was written (`connection_name`, `0154`).

## MCP surface

`add_comment`, `edit_comment`, `delete_comment`, `list_comments`
(paginated by `seq`, `order` from either end, with author names and `reply_to`). Permission group `chat` (the same group as board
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

`comment_created` (`board_id`, length bucket, whether it is a reply, how many
files), fired when the echo retires. The
`card-comments-open` perf mark → `panel_open`.

## Known gaps

- `comment_created` is never sent, so comments are not counted.
