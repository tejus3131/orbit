# Feature: Mentions and access requests

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-08 · **Describes:** current · **Cards:** #75→#111, #119
**Purpose:** Referencing people, teams, cards, boards, and tags in text, who gets notified, and the flow when a mentioned person can't see the board.

## What it does (user's words)

"I type @ to mention a person or team, or link a card, board, or tag. The
people I mention get notified. If someone I mention can't see this
board, Orbit tells me before it fails silently, and I can grant them
access or ask an admin to. A card or board I reference shows a backlink,
so its readers can see where it was discussed."

## Rules & limits

**Syntax** (markdown links, parsed in `public.parse_mentions`,
migration `0104`, amended `0141` — one SQL parser for both write paths).
`@` always names a team: a person is their own team in the workspace
(ADR-0031). Each link
points at an id, and the label is resolved at render time:

| Link                                                               | Effect                                                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `[Name](team:<person-id>)`                                         | direct mention: notification kind `mention`                                                                   |
| `[Team](team:<uuid>)`                                              | a group: fans out to each member as their own row (`0023`)                                                    |
| `[All](all:everyone)`                                              | `@all`: every audience member counts as directly mentioned, except people at level `none`                     |
| `[#12 Title](card:<uuid>)`                                         | card backlink: a `mentioned` event on the cited card's timeline (`0062`, `0065`)                              |
| `[Board](board:<uuid>)`                                            | board backlink: a message in the cited board's chat (`0066`). Needs `edit` there; skipped if self-referencing |
| `[Ada in Roadmap](message:<uuid>)`, `[Ada on #12](comment:<uuid>)` | one message or comment; the chip opens it (`/m/<uuid>`)                                                       |
| `[tag](tag:<uuid>)`                                                | appears on the tag's page (`0064`)                                                                            |

- **Names with special characters:** a bracket would end the link early, so
  the editor and the backlinks save `[ ] \ < |` and the backtick as HTML
  entities (`[&#91;Q1&#93; Plan](board:…)`): `src/lib/reference-label.ts`, and
  `md_label` in SQL (`0176`). Readers also take `[[Q1] Plan](…)` and
  `[\[Q1\] Plan](…)`, which older messages and agents write.
- **A pasted Orbit address** becomes one of these: `referenceForUrl`
  (`src/lib/orbit-links.ts`) asks for its name under the writer's own rights. A
  bare address in a text shows as the chip when the reader's screen knows the
  thing (`src/lib/markdown.ts`).
- **Where mentions work:** board chat, card comments, card descriptions, channels and direct
  messages.
- **Who is notified:** only people who can see the board.
  `notify_chat_mentions` (`0113`, the audience resolver both write
  paths run; the rows themselves land through the comment and message
  writers) mirrors `user_board_access`. Mentions are loud (toast, sound,
  push) at every chat level except `none`. DND silences toasts and push.
- **Blocked mentions start the access flow** (`0021`, `0043`;
  `src/lib/access.ts`):
  - **Grant** directly if the author is a workspace owner/admin, has
    `edit` on a board with access delegation on, or is a team admin on
    the board. The grant is `edit` (one `board_access` row
    for the person's team or the group). The withheld mention is then delivered, along
    with `access_granted` (to the subject) and `access_provided` (to the
    author).
  - **Request** otherwise: an `access_request` notification goes to every
    workspace owner/admin except the author.
  - **Resolve** (owners/admins): grant or deny. The first to act resolves
    it for everyone. Askers get `access_provided` / `access_denied`, and
    on a grant the subject gets the mention.
- **The denied board page asks for the viewer themself** (`0109`, card
  #119): its "Request access" button runs `self_request_board_access`,
  a SECURITY DEFINER op — board RLS hides the row from exactly the
  person a 403 is for, which is why the mention flow above cannot serve
  them. The contract:
  - the requester is pinned to the JWT subject (they can only ask for
    themselves);
  - the reply is identical whether the board is missing, the caller is
    outside its workspace or the ask was recorded — the op is never an
    existence oracle, so the button's "sent" state is all the UI can
    claim;
  - only members of the board's workspace are recorded; everyone else
    gets the same neutral reply and nothing is written;
  - a pending `(board, subject)` ask sends nothing new (the same dedupe
    the op runs, `0090`), and the op never grants access — the admins
    resolve it with the same resolve op above.
- Notification bodies are excerpts of up to 200 characters.

## Data

`notifications` and the events they point at (kinds `mention`,
`access_request`, `access_provided`, `access_denied`, `access_granted`), `board_access`,
`events` (`mentioned` backlinks), `messages` (board backlinks).
Backlink writers: `log_card_mentions`, `log_board_mentions`
(`SECURITY DEFINER`, so a viewer's mention of a card still logs).

## Web surface

The mention picker in every composer (`SmartTextarea.tsx`). The
access panel after sending when someone's blocked. Access-request
actions inside notifications (`AccessRequestActions.tsx`). The denied
board page's "Request access" button (`StatusPage`'s 403 +
`requestSelfBoardAccess` in `src/lib/access.ts`; no OS push on this
path — the admins' realtime notification is the delivery). Chips render
current names from the store or snapshot (`ui-data.md` rule 4).

## MCP surface

`check_mention_access` (blocked users and teams, plus `can_grant` /
`can_request`, so agents can stop and ask their human),
`grant_board_access`, `request_board_access`, `answer_access_request`.
The self-request op (`0109`) is web-only: the MCP tool stays on
`mcp_request_board_access` (it asks for mentioned subjects on a board
its caller can see — a different flow), name and schema unchanged; the
self-request function carries the same `mcp_scope_ok` / `mcp_op_ok`
checks should an MCP tool ever route to it.
`add_comment` and `post_board_message` deliver `team:` mentions of
people and groups (`0044`, `0141`), with per-person chat levels, `@all`, and the
`withheld_mentions` report (`0104`). The syntax is in every chat-tool
description (`MENTION_SYNTAX`, `supabase/functions/mcp/tools/shared.ts`).
Permission group `access` (grant and resolve need admin).

## Network & failure behaviour

Notification and backlink writes are best effort. They're logged and
never fail the message (the push fan-out in `notify.ts`; the rows
themselves are written by the database op in the message's own
transaction, `0104`/`0113`). The message
itself is optimistic (see [board-chat](./board-chat.md)).

> **Offline ([ADR-0026](../../decisions/0026-offline-is-read-only.md)):**
> Nothing can be posted, so nothing is mentioned. Granting, requesting
> and resolving access are unavailable, with the reason shown.

## Telemetry

`notification_clicked` is captured on the toast and bell surfaces (see
[notifications-and-push](./notifications-and-push.md)).

## Known gaps

- **Silently dropped for agents** unless they call
  `check_mention_access` first. The tool description says so, but
  nothing enforces it. The op's `withheld_mentions` report (below)
  tells the agent what actually could not be delivered.
- **Assignment notifications skip the access filter** (see
  [assignees](./assignees.md)).

## Single write path (`0104`, card #131)

Posting, editing and deleting comments and board messages runs in the
per-op functions (`mcp_add_comment`, `mcp_edit_comment`,
`mcp_post_board_message`, `mcp_edit_board_message`) for BOTH the web
app and MCP tools: the op owns mention parsing
(`parse_mentions`), access checks, backlinks, notifications and the seq
allocation, in one transaction. Both paths get the same result shape:
`message` (the minted row), `delivered_mentions` (user ids actually
notified) and `withheld_mentions` (people/teams that could not be
notified, with names) — the web wrapper shows the withheld report as a
toast in the composer, the MCP tool returns it to the agent, and the
web wrapper web-pushes the loud rows the op returns
(`pushNotifications`, `src/server/notify.ts`).
