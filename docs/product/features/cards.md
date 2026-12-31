# Feature: Cards

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-29 · **Describes:** current · **Cards:** #144, #118
**Purpose:** The unit of work: creating, editing, numbering, prioritising, moving, and resolving cards. Cards are never deleted.

## What it does (user's words)

"A card is a task. It has a title, a markdown description, a priority,
tags, and assignees. Every card gets a number like #42 that's unique in
my workspace, so I can reference it anywhere. I drag it between lists.
When it's done or no longer relevant I **resolve** it. It leaves the
board but is never lost, and I can bring it back."

## Rules & limits

- **Who:** `edit` access creates, updates, moves, and resolves
  (`cards_insert_edit`, `cards_update_edit`, `0004_workspaces.sql`;
  `resolve_card` checks `edit`, `0059`). Viewers read and comment.
- **Title** 1–200 characters (`0001`). **Description** ≤ 8,000
  characters, markdown with mentions (truncated by `updateCard` and
  `mcp_exec`). Every text box shows its formatting while you type
  (`src/components/board/SmartTextarea.tsx`).
- **Numbers** (`0023_teams_org_numbers_workspace.sql`): a `BEFORE INSERT`
  trigger (`assign_card_number`) takes the next value from
  `workspace_counters`, so `#N` is unique **across the workspace**, not
  per board. Search accepts `#N` or a bare `N` (`searchCards`, MCP
  `search`, `0096`).
- **Priority** (`0017`): `low` | `medium` | `high` | `urgent`, or none.
- **Position:** fractional. New cards append at an allocated position
  (`allocate_card_position`, `0034`). Moves set the position the client
  computed (`planDrop`, `src/lib/card-drop.ts`). The server rejects
  positions ≤ 0 or ≥ 1e15 (`moveCard`). A card can't move to another
  board's list (`moveCard`, plus a DB trigger).
- **Never deleted** (`0059_resolved_cards.sql`). `guard_card_delete`
  refuses every delete except purges (`orbit.purge`, latest in `0085`).
  MCP has no delete tool (`mcp_delete_card` always refuses).
- **Resolve** (`resolve_card`, `0059`): sets `resolved_at` /
  `resolved_by`, hides the card from its list, and logs it. A resolved
  card stays editable and keeps logging, but can't be **moved** until
  unresolved (`moveCard`, `mcp_exec` `move_card`). **Unresolve**
  restores it to its list, or the board's first list if that list is
  gone, healing the position to a free midpoint.
- **Creating** (`0160`): a card can be made with its description, priority,
  tags, assignees and links in one call, so it never shows up half filled in.
  An unknown tag or person, or a link another open card has, refuses the whole
  call. New assignees and people the description mentions are notified, once,
  also when the call is repeated.
- **Links** (`0155`): up to 50 web addresses on `cards.links`, in the order
  they were added. `card_link_key` decides when two are the same: `http` and
  `https`, `www.`, a trailing slash and an `#anchor` do not count, and every
  page of a GitHub pull request or issue is that pull request or issue. A
  link stands on **one open card per board**; adding it to a second refuses
  with `CONFLICT` and names the first. Resolved cards do not count, so
  reopening one can leave two cards with a link: nothing is taken away. Only
  `http(s)` addresses without a login in them are links; the table refuses
  the rest. A link does not show the state of its pull request.
- **Status line and "needs you"** (`0158`): `cards.status_line` is one line of
  plain text, 140 characters at most, and `cards.needs_you` says the card
  waits for a person. `set_card_status` sets both and adds no comment; a
  change is in the activity. The mark goes when a person comments, moves the
  card to another list or clears it, and when the card is resolved. An
  agent's own comment or move leaves it: triggers on the tables decide, so
  every way of writing counts. Whoever is on the card, and the person the
  agent works for, are told (`0161`).
- **Questions** (`0159`): `cards.questions` holds what agents asked, with 2 to
  4 choices, one of them recommended. Asking marks the card as needing a
  person. A click, or the person's own words, posts that person's comment
  with the question quoted, closes the question and ends the mark unless
  another question waits. Only people answer: `answer_card_question` is no
  tool. One answer per question; a second is refused and names the first.
  Up to 5 open questions; the last 10 answered ones stay on the card.
- **Agent notes** (`0158`): one document per card and per board in
  `agent_notes`, 20,000 characters at most. They are not comments: not
  counted, not in the activity, no notification, and `updated_since` does not
  see them. A write names the version it read and is refused when that is old.
  Reading them takes view access, writing them edit access. They load when
  opened, so they need a connection.
- **Claims** (`0155`): `cards.claim` says which agent works on the card and
  until when (30 seconds to 24 hours). One `UPDATE` takes it, so two agents
  never both get it. An expired claim counts as none, everywhere, without a
  clean-up job. The holder renews or releases with the token it was given;
  the row keeps only the token's hash. A person with `edit` access can
  release any claim in the app. Resolving ends it. People can always change a
  claimed card. Agents are held to it (`0166`, ADR-0039): an edit, move,
  resolve or status line is refused when its `claim_token` is no longer the
  card's, or when it has none and another connection holds the card.
- **Retries and stale edits by agents**: `client_op` makes a repeated
  `create_card`, `add_comment` or `post_board_message` answer with the first
  one. `expected` on `update_card` and `move_card` refuses a change to a field
  someone else changed since the agent read it.

## Data

`cards` (`number`, `title`, `description`, `priority`, `position`,
`list_id`, `board_id`, `created_by`, `resolved_at`, `resolved_by`,
`links`, `claim`, `client_op`), `card_counters` (comment count), `card_tags`,
`card_assignees`, `events` (timeline). See
the timeline-and-events spec (part 2 of the product docs).

## Web surface

- **Add card** in the board's header opens a form with every field and a choice
  of list (`NewCardDialog.tsx`). What is typed is kept per board for the tab.
  It is the one place to add a card: `C` opens it on the list you point at,
  and `↵` in the title adds the card.
- **Colour cards by priority** (Appearance, off until turned on): each priority
  tints its cards. It is `accounts.priority_colors`, so it follows the person
  to every device and nobody else sees it. The word stays on the card.
- Card faces in columns (`CardFace.tsx`). Drag and drop between and
  within lists (`card-drop.ts`).
- A card shows its status line under the title and a "Needs you" mark. While
  any card has the mark, the board header shows how many. The button opens a
  side panel (`NeedsYouPanel.tsx`, `?needs=you`) with those cards, the most
  pressing first: answer a question there, reply, clear a mark, or open the card.
  Back returns from the card to the list.
- Open questions stand above the open card's tabs (`CardQuestions.tsx`), with a
  button per choice and a field for own words. A card that waits without a
  question gets "Yes, go ahead" and the same field; the reply is a comment that
  quotes the status line. People with view access see
  them without buttons, as they cannot comment.
- "Agent notes" is folded away at the end of the card's details, and of the
  board's settings (`AgentNotes.tsx`). A person with edit access can change
  them; when an agent wrote in between, the text stays and saving again is a
  choice.
- A card shows its first two links and, while an agent holds it, a robot with
  the agent's label (`CardMarks.tsx`). It goes by itself when the claim ends.
- The card drawer (`CardDrawer.tsx`): title, links and claim
  (`CardLinksRow.tsx`), description editor with
  mentions (`SmartTextarea.tsx`), priority, tags (`TagInput.tsx`),
  assignees, comments, timeline, resolve. Deep link `/b/<id>?card=<cardId>`.
- Resolved cards are listed in board settings for unresolving, and in
  search with the resolved filter.

## MCP surface

`create_card` (appends to a list; takes `tag_ids`, `assignees` and `links`; an unknown tag
or person, or a link another open card has refuses the whole call), `update_card` (title, description,
priority, **full replacement** sets of `assignees` and `tag_ids`),
`move_card` (omit `position` to append), `get_cards` (a list or a whole
board, paginated; open cards unless `status` says otherwise; briefs without
descriptions, with `updated_at` — comments and timeline entries count — and the
first line of the last comment; `updated_since` and `description_chars` narrow
them, `0154`), `get_card` (one card in full, by id or number, `0152`),
`get_card_events`, `resolve_card`, `unresolve_card`, `claim_card`,
`claim_next_card`, `release_card`, `add_card_link`, `remove_card_link`,
`set_card_status`, `set_notes`, `append_note` (these eight come with
`update_card`), `ask_on_card` (comes with `add_comment`), `finish_card` (`0167`; needs both
`update_card` and `add_comment`), `get_notes` and `get_updates` (come
with `get_cards`) and `find_cards_by_link` (comes with
`get_cards`). Permission group
`cards`: `read`, `create`, `update` (update + move), and `delete`, which
is labelled "Resolve cards" and grants `resolve_card` / `unresolve_card`.

## Network & failure behaviour

All card ops are optimistic (`create-card`, `update-card`, `move-card`,
`resolve-card`, `mark-card` in `src/lib/board-ops.ts`). They apply instantly, relay
to other viewers, and retire on the database echo. A failure reverts the
card and shows a toast (`FailureToasts.tsx`) with a Retry. The ACK
timeout is 10 s and peers' predictions expire after 15 s
(`src/lib/sync/engine.ts`). A write already being sent when the connection
drops stays queued on the device and is sent on reconnect (#144).

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> Cards are readable; creating, editing, moving, resolving and
> unresolving are unavailable. MCP card tools are online-only.

## Telemetry

`card_created` (on the echo of `create-card`), `card_completed` (fired
on **resolve**) and `card_moved` (on the echo of the drag's own move
op — the heals a degenerate drop re-spreads never count), all from
`src/components/board/route/create-board-ops.ts`. `tag_applied` fires
from the same file when a card edit applies a tag the card didn't have
(`kind: card`).

## Known gaps

- **Web writes aren't atomic.** `updateCard` replaces tags and assignees
  as a delete followed by an insert, in about 13 sequential calls (audit
  A-34). A failure part-way can leave a card without its tags.
- **Due dates don't exist**, although the `card_created` property
  `has_due_date` is sent (always `false`).
- The persistent outbox (#144) and per-panel error boundaries (#118)
  aren't shipped yet.
