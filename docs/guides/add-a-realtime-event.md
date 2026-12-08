# Add a realtime event

**Type:** Guide
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-08
**Describes:** current
**Purpose:** How a database change reaches every open screen (trigger-sent broadcasts on the v2 data topics, the transport and hub, client engines and relays) and how to add a new one without making the canonical test worse.

> **The canonical test:** a one-row change updates every surface in one
> frame, with zero refetches or resyncs (AGENTS.md). Each section below
> says what a new event costs against it.

**Delivery is rt v2 (ADR-0030).** Database triggers `realtime.send` a
private broadcast on `board:<id>:<v>`, `workspace:<id>:<v>` or
`user:<uid>`; the browser's one transport (`src/lib/rt/connection.ts`,
the only module that opens data-topic channels) decodes it and hands it
to the consumer. There is no server `live()` producer and no
`postgres_changes` binding anywhere in `src/` — `scripts/check-realtime.mjs`
(part of `pnpm lint`) fails the build on either. Don't add a channel when
an existing topic can carry the event.

---

## 1. The moving parts

```
Postgres row change
  └─ AFTER row trigger ── realtime.send(private) ── board:<id>:<v> | workspace:<id>:<v> | user:<uid>
       └─ browser transport (src/lib/rt/connection.ts, one WebSocket via browserClient())
            ├─ board rows  → decode to FoldEvent → planFold/applyFold (in memory) → engine merge
            ├─ workspace rows → entity store writers + the detail folds (rt-detail.ts)
            ├─ id-only notices → one targeted, RLS-scoped read (inbox, membership, profile, boards)
            └─ echo → retires pending ops (src/lib/sync/engine.ts)

Browser-to-browser (never trusted, latency only):
  presence-board-<id>  ops relay + presence     src/lib/presence.ts
  ws-relay-<id>        workspace ops relay       src/lib/workspace-relay.ts
```

The server render has no transport: it reads each surface's snapshot once
(`boardSeed` / `boardsSeed`, `src/lib/boards/seed.ts`) and the stream ends.

## 2. Adding an event: decide where it goes

| The change is…                                 | Put it in                                                                   |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| a row on a board (or a card on it)             | the `board:<id>` topic: a trigger envelope + a fold event (§ 4)             |
| workspace roster, invites, tags, teams, access | the `workspace:<id>` topic (trigger notice + fold in `rt-detail.ts`)        |
| the dashboard's board list                     | the `workspace:<id>` board notices (`src/lib/boards/rt-dashboard.ts`)       |
| something for one user only                    | the personal `user:<uid>` topic (`notifications-rt.ts`, `rt/user-watch.ts`) |
| an instant hint before the write lands         | the op relay (board-ops / workspace-ops), **plus** a durable trigger above  |

A new topic shape (a new channel per viewer) is an RFC trigger
(`docs/process/README.md` §6: "any new realtime topic").

## 3. The database side

Every table that must reach a browser gets an AFTER row trigger that sends
a typed envelope (full row + `rev`) or an id-only notice, exception-guarded
(A3) and `private=true`. Never edit the `supabase_realtime` publication or
a table's replica identity for delivery — nothing reads them any more.
Attach `bump_board_revision` for board tables (see
[add-an-entity.md](./add-an-entity.md) §3): the revision is what lets the
client's revision-gated poll and the D4 catch-up know something changed.

### The broadcast triggers (0130: lists, cards, boards — 0131: the join tables, counters, access notices, tags, team_members — 0132: the workspace topic — 0133: comments, chat, events — 0134/0139: the personal topic)

ADR-0030's typed broadcast path is the only delivery path: `0130_rt_v2_board_triggers.sql` attaches AFTER row triggers on
**lists, cards and boards** that `realtime.send` a private broadcast
envelope on `board:<board_id>:<version>` (the version read from
`realtime_topic_versions` with 0128's coalesce-1 semantics — a board
with no version row lives on topic `:1`). `0131_rt_v2_board_triggers_b.sql`
extends the same pattern to **card_tags, card_assignees, card_counters,
board_revisions** (full row + `rev` on the board topic; the composite
PK's envelope `id` is `card_id`, and the `revision` entity is the bump
itself), **board_access** (an id-only notice on the board topic AND the
workspace topic, per D2; it is sent as `board_access` for a person's grant
and `board_team_access` for a team's), and **tags /
team_members** (full row on the workspace topic).
`0132_rt_v2_workspace_triggers.sql` completes the workspace topic and
adds D3's counter:

- **`workspace_revisions`** (D3, the 0032 shape): one row per workspace,
  bumped by `bump_workspace_revision_*` triggers — named so they sort
  before the `rt_*` broadcasts — in the same transaction as every change
  that broadcasts on the workspace topic (workspaces, memberships (entity `workspace_member`),
  teams, team_members, tags, workspace_invites, boards, board_access,
  board_team_access, profiles). Every workspace-topic full-row envelope
  carries `rev` = the committed value; the D2 notices stay exactly
  `{entity, id, op}`.
- **Full row + rev on the workspace topic**: workspaces,
  workspace_members (composite PK: the envelope `id` is the workspace
  id), teams, team_members, tags.
- **Id-only notices on the workspace topic** (D2): boards (the
  workspace-topic half of the board+workspace notice, insert/update
  only) and workspace_invites — never an email or a token.
- **The profiles fan-out**: a display-field change (display_name,
  avatar_url — never email/username/theme) emits ONE `{entity: 'profile',
id, op, rev, row}` event per workspace the person belongs to, each on
  that workspace's topic.
- **The feed-changed notice** (D6): the tags trigger also emits an
  id-less `{entity: 'feed', op}` notice on the same topic; no feed
  content ever rides it.

`0133_rt_v2_board_triggers_c.sql` finishes the board topic
(`0131`'s shape — one function per table, so every `new.<col>`
reference is compile-safe against its own rowtype):

- **`messages`** (entity `card_comment` for a card's channel,
  `board_message` for a board's, since `0144`): full row + `rev` on the
  board topic. The
  0057 tombstone flip (`delete_comment` / `delete_board_message` set
  `deleted_at`) ships as `op: 'delete'` with **no row**; a tombstone
  touched again is silent; the tombstone columns (`deleted_at`,
  `deleted_by`, `deleted_as`, `deleted_as_team_id`) are never
  broadcast. A hard-delete cascade (a card/board purge) emits one
  delete per row on a live board; a dead board is skipped.
- **`events`** (entity `event`): full row + `rev`, **AFTER INSERT
  only** — the log is append-only (ADR-0004) and D4's replay source.
  The envelope `id` is the bigint identity (the monotonic cursor),
  not a uuid. `detail` rides whole: the `events_select` policy admits
  the full row to every board reader, so the payload is exactly as
  wide as the SELECT policy — and the table's `workspace_id` column
  stays off the wire (the ADR's narrower list wins). `events` does not
  bump the revision; the envelope carries the committed value read at
  fire time.

`0134_rt_v2_user_topic.sql` opens the **personal topic** `user:<uid>`
(ADR-0030's payload table, D2 — card #287):

- **Id-only notices, exactly `{entity, id, op}`** — no row, no `rev`
  (the user scope is unversioned; the targeted RLS-scoped read is the
  truth): `notifications` (entity `notification`, to the row's
  `account_id`, insert/update/delete), a member's OWN `workspace_members`
  rows (entity `workspace_member`, id is the workspace id — the
  composite-PK rule), and `workspace_invites` addressed to them (entity
  `workspace_invite`; create, revoke, and the accept-elsewhere
  transition — the invitee's email resolves to their profile, the #140
  parity). This is the database-layer replacement of the
  former `notificationsStream` and `myMembershipWatch` producers (both removed by #296).
- **A removal cannot revoke the personal topic**: it is keyed by the
  user's own uid, so the same transaction that rotates the
  workspace/board topics (0129) still lands the removal notice.
- **Silent paths** (documented in the migration): an invite whose email
  has no profile (pre-signup), an invite UPDATE that is not the accept
  transition, and a recipient whose profile is already gone.
- `workspaces` is NOT on the personal topic — the ADR assigns it to the
  workspace topic only.
- `0139_rt_v2_profile_theme_notice.sql` (card #296) adds the owner's own
  `user_profile` notice (entity `user_profile`, id = the profile id,
  `op: 'update'`) when theme, display_name, avatar_url or username changes
  — the replacement of the last browser `postgres_changes` binding. The
  client (`src/lib/rt/user-watch.ts`) answers it with one targeted read of
  its own profile row; no theme value rides the wire.

Shape rules (pinned by `supabase/tests/38_rt_v2_board_triggers.test.sql`):

- **Envelope** (lists, cards): `{entity, id, op, rev, row}` — `row` is
  an **explicit column list**, never `to_jsonb(NEW)`, so a new column
  cannot leak into the wire unreviewed (A2). `rev` equals
  `board_revisions` after the change, because the trigger runs AFTER
  the revision bump.
- **Boards notice**: `{entity, id, op}` exactly — no row, no rev
  (subscribers re-read the board row; the notice is a nudge).
- **Lists soft delete** (the 0115 `deleted_at` mark) emits
  `op: 'delete'` with **no row**; a purge delete of a live-board list
  emits the same. Cards are hard-delete-only and emit `op: 'delete'`
  carrying the last-known id. A board DELETE cascades silently: the
  dead board's topic is skipped (the 0032 pattern).
- **Every send passes `private=true`** (realtime.send's 4th argument) —
  the topic is served through RLS-authorized subscription only.
- **A3 guard**: each send sits in an exception guard. A failed send
  never fails the write; `board_revisions` moves past the last
  delivered event and the revision-gated poll heals the gap. (Since
  0131 the bump's own `revision` event also rides the topic, so the
  committed rev is itself delivered — a second heal path, pinned by
  suites 38 and 39.)
- **A plpgsql trap 0131 hit**: plan the trigger's branches with `IF`
  statements, not `CASE` _expressions_, before touching `new.<col>` —
  plpgsql plans the whole expression, so `new.card_id` on a
  `board_revisions` row (or `new.id` on a composite-PK row) aborts the
  write with a 42703, guard or no guard.
- **D4 replay source**: `rt_board_change_log` is a **view over the
  events table** (0075), not a second log. RLS-scoped (a
  `security_invoker` view), so a reader sees only boards they can read.
  Known under-reporting (list rename/description not logged by 0076;
  purge cascades log nothing) is healed by the revision check, not by
  widening the events.
- **Writer-agnostic**: the trigger fires on the row, so a web write,
  an MCP write and a direct SQL write all emit the same envelope. The
  timing budget measured on card #285: +0.01–0.06 ms p95 per row.

To add another entity to this path, follow 0130/0131/0132: explicit
columns in the envelope, the A3 guard, the trigger ordered after the
revision bump, `private=true`, and a suite pinned like 38/39/40 (per
table × op:
exactly one event, the exact `jsonb_object_keys` set, web and MCP both
emit, cascades skip dead scopes). A new _topic_ shape
(not `board:<id>:<version>` / `workspace:<id>:<version>`) is an RFC
trigger (`docs/process/README.md` §6).

## 4. Board topic: add a fold event

The fold keeps the engine's snapshot in memory and applies event batches
without re-querying (`src/lib/board-fold.ts`); the v2 board source
(`src/components/board/route/board-rt-v2-source.ts`) decodes envelopes into
`FoldEvent`s (`src/lib/rt/envelope.ts`).

1. **`FoldEvent`** (`board-fold.ts`): add a variant carrying what the
   fold needs from the payload, e.g.
   `{ kind: 'widget-upsert'; row: WidgetRow }`.
2. **`FoldPlan` + `planFold`**: collect the variant, deduped by id, last
   write wins, deletes win over touches. Keep it **pure**: every ordering
   edge is unit-tested.
3. **`applyFold`**: apply the plan to the snapshot draft. Return `true`
   only when a full re-snapshot is the only correct answer. Never mutate
   a card already yielded in place — a changed card lands as a NEW object
   (`{ ...card }`), untouched ones keep their identities (#243, L1 rule 6).
4. **Decode it**: add the entity to `RtEntity` (`src/lib/rt/envelope.ts`)
   and map its envelope to the new event in `envelopeToFoldEvents`.
5. **Tests**: `src/lib/board-fold.test.tsx` (the event alone, mixed with
   deletes, out of order) and `src/lib/rt/envelope.test.tsx`.

Prefer, from best to worst:

- **Fold from the payload** (zero queries): the row is complete.
- **`card-touch`** (one `CardView` fetch for that card): the card's joined
  view changed and the payload doesn't carry it.
- **`resync`** (a full re-snapshot): only for visibility-shaping changes
  (`access`, `board-delete`, `vocabulary`). Every resync emits
  `sync_resync` telemetry with its trigger; a spike means the canonical
  test is failing in production.

Chat, comments and the timeline ride the board topic's hub
(`src/lib/rt/board-topic.ts`): their rows land in per-surface pages, not in
the fold.

## 5. Notices and the personal topic

An id-only notice (D2) carries `{entity, id, op}` and no value; the
consumer's own targeted read is the truth. Add the entity to
`RtNoticeEntity` and `NOTICE_ENTITIES`/`NOTICE_READS`
(`src/lib/rt/connection.ts`), then handle it in the consumer's
`onNotices` — see `src/lib/notifications-rt.ts` (inbox) and
`src/lib/rt/user-watch.ts` (own profile, own membership). Hold the topics
through the transport's ref-counted `acquire`/`release`; never open a data
topic channel anywhere else.

## 6. The client side

- Engines pull a source wrapped in `cachedStream(key, …)` so the cache
  refreshes on every yield; the engine (`createEngine` in
  `src/lib/sync/engine.ts`) merges each durable value. `merge` protects
  guarded entities, `ingest` feeds the entity store, and `echo` predicates
  retire pending ops.
- Engines keep converging when realtime silently dies. A durable poll
  (`POLL_MS = 20_000`) calls `refresh`. The board route's refresh is
  revision-gated: one tiny `getBoardRevision` read, then a full snapshot
  only if the revision moved.
- If a new snapshot field must survive local ops, extend the engine's
  `merge` / `clone`.
- If it carries a shared vocabulary, extend `ingestBoardSnapshot` /
  `ingestWorkspaceDetail` (`src/lib/entity-store.ts`).

## 7. The relay (optional, latency only)

For the author's change to appear on other screens **before** the
database echo, add an op kind to `src/lib/board-ops.ts` (relayed on
`presence-board-<id>`) or `src/lib/workspace-ops.ts` (relayed on
`ws-relay-<id>`). See
[add-a-mutation-or-mcp-op.md](./add-a-mutation-or-mcp-op.md) §8–9.
Relays are display hints. The channel doesn't authenticate the payload's
author, receivers apply it as **provisional**, and only the durable echo
retires it (15 s TTL otherwise). Never relay without a durable trigger
behind it.

## 8. Verify

- `supabase start && supabase db reset`, then `pnpm dev:node` (workerd
  can't reach local realtime).
- Two browsers, two users. Make the change in one and watch the other
  update without a reload. Make it as an MCP agent too: agent writes
  produce the same echo.
- pgTAP: pin the envelope's exact key set per table × op (suites 38–46 are
  the templates).
- `pnpm preflight`, then `pnpm preflight:full` (server tests on the
  local stack).

## Checklist

- [ ] Event routed to an existing topic (new topic shape ⇒ RFC)
- [ ] Trigger with an explicit column list (never `to_jsonb(NEW)`), A3 guard, `private=true`; `bump_board_revision` attached for board tables
- [ ] Payload no wider than the table's SELECT policy (else an id-only notice)
- [ ] Board: `FoldEvent` + `planFold` + `applyFold` (pure) + envelope decode + fold tests; no `resync` unless visibility changes
- [ ] Notice: entity added to the transport's notice tables and handled by the consumer
- [ ] Engine `merge`/`clone`/`ingest` updated if the snapshot shape grew
- [ ] Optional relay op backed by a durable echo
- [ ] Two-browser + agent write verified; pgTAP pins the key set
