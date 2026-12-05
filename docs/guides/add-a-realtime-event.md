# Add a realtime event

**Type:** Guide
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-05
**Describes:** current
**Purpose:** How a database change reaches every open screen today (server `live()` producers bound to `postgres_changes`, the board fold, client engines and relays) and how to add a new one without making the canonical test worse.

> **The canonical test:** a one-row change updates every surface in one
> frame, with zero refetches or resyncs (AGENTS.md). Each section below
> says what a new binding costs against it.

**Today vs target:** ADR-3 targets typed broadcast events on one board
topic and one workspace topic per viewer. Today live data is
**`postgres_changes`**, subscribed **on the server** inside `live()`
generators, and RLS is checked per change per subscriber. A viewer on a
board page holds several channels (audit A-01 / A-36). Don't add a
channel when an existing producer can carry the event.

---

## 1. The moving parts

```
Postgres row change
  └─ supabase_realtime publication ── postgres_changes (RLS-filtered per subscriber)
       └─ server live() producer (src/lib/*.ts, 'use server', caller's JWT)
            ├─ boardStream: FoldEvent → debounce 80 ms → planFold/applyFold (in memory) → yield
            └─ the others: wake → debounce 120 ms → re-read the whole snapshot → yield
                 └─ client liveQuery(producer) → cachedStream (IndexedDB) → engine merge
                      ├─ ingest → L2 entity store (tags, card_tags)
                      └─ echo → retires pending ops (src/lib/sync/engine.ts)

Browser-to-browser (never trusted, latency only):
  presence-board-<id>  ops relay + presence     src/lib/presence.ts
  ws-relay-<id>        workspace ops relay       src/lib/workspace-relay.ts
```

### Producers today

| Producer (file)                                       | Channel                 | Bindings                                                                                                                                                                                                                                                                                                             | On change                                             |
| ----------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `boardStream` (`src/lib/boards/stream.ts`)            | `board:<id>`            | lists, cards, boards, board_access, board_team_access, board_messages, board_revisions, events (filtered by board); tags (by workspace); team_members (own `user_id`); card_tags, card_assignees, card_comments, card_counters (unfiltered — the rule-3 named exception, `docs/architecture/layers/l1-transport.md`) | fold, or re-snapshot on `resync` and every 20th batch |
| `boardsStream` (`src/lib/boards/stream.ts`)           | `boards:all`            | boards, board_access, teams, board_team_access (the viewer's workspaces, `in`-chunked); boards (owner's legacy workspace-less rows); workspace_members, team_members (own `user_id`) — built by `dashboardBindings` (`src/lib/realtime-scopes.ts`)                                                                   | re-snapshot                                           |
| `workspaceStream` (`src/lib/workspaces/streams.ts`)   | `ws-delta:<id>`         | workspace_members, workspace_invites, workspaces, tags, teams, boards (filtered); board_access, team_members, board_team_access (by the `workspace_id` 0095 denormalized onto them)                                                                                                                                  | re-snapshot                                           |
| `myMembershipWatch` (`src/lib/workspaces/streams.ts`) | `my-memberships:<user>` | own workspace_members rows; workspaces UPDATE (the viewer's workspaces, `in`-chunked)                                                                                                                                                                                                                                | yields `'removed' \| 'changed'`                       |
| `notificationsStream` (`src/lib/notifications.ts`)    | `inbox`                 | notifications filtered by `user_id`                                                                                                                                                                                                                                                                                  | re-snapshot (50 rows)                                 |

Every producer follows the same shape (copy it):

1. `'use server'`, then `createSupabaseRequestClient()`, then **await
   `auth.getUser()` before subscribing**. Otherwise the socket joins
   anonymously and RLS silently filters every event to nothing (comment
   in `boardStream`).
2. `const control = producerControls()`. Handlers call
   `control.onChanged` (or `push(event)` in the board stream).
3. Bind a `'system'` handler that logs `status === 'error'`. A binding
   on a table that isn't in the publication shows up **only** there.
4. Yield the current value first (the reconnect contract), then loop:
   sleep until woken, return on `control.dead`, debounce, re-check
   `pending`, yield.
5. `finally { supabase.removeChannel(channel) }`.

## 2. Adding an event: decide where it goes

| The change is…                                 | Put it in                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| a row on a board (or a card on it)             | `boardStream`, as a fold event                                             |
| workspace roster, invites, tags, teams, access | `workspaceStream` (re-snapshot)                                            |
| the dashboard's board list                     | `boardsStream` (re-snapshot)                                               |
| something for one user only                    | `notificationsStream`-style, filtered by `user_id`                         |
| an instant hint before the write lands         | the op relay (board-ops / workspace-ops), **plus** a durable binding above |

A new producer (a new channel per viewer) is an RFC trigger
(`docs/process/README.md` §6: "any new realtime topic").

## 3. The database side

```sql
alter publication supabase_realtime add table public.widgets;
```

- **Filterable column.** `postgres_changes` filters on a column of the
  row itself (`board_id=eq.<id>`, `workspace_id=eq.<id>`, `user_id=eq.<me>`
  — one filter per binding; a viewer spanning several workspaces uses an
  `in.(…)` chunk, `src/lib/realtime-scopes.ts`). If the table has no
  scope column, denormalize one (0095 added `workspace_id` to
  `team_members`, `board_access`, `board_team_access`, `board_messages`
  and `card_comments` — a BEFORE INSERT trigger from the parent, the
  parents' workspace is immutable). The card-side join tables are the
  one named exception that stays unfiltered (L1 rule 3).
- **DELETE payloads** carry only the old primary key by default. A
  filter on a **non-key** column then cannot evaluate and Realtime
  drops the DELETE (the #232 bug class) — set `REPLICA IDENTITY FULL`
  on the table (0095 did: boards, teams, team_members, board_access,
  board_team_access, board_messages; pinned in
  `supabase/tests/04_invariants.test.sql`). Key-only filters evaluate
  out of the PK and need nothing. Check what your handler reads from
  `old` either way.
- **Board revision.** Attach `bump_board_revision` (see
  [add-an-entity.md](./add-an-entity.md) §3). The revision event is what
  lets the client's revision-gated poll and cache know something changed.

### The v2 broadcast path (0130: lists, cards, boards — 0131: the join tables, counters, access notices, tags, team_members — 0132: the workspace topic — 0133: comments, chat, events)

`postgres_changes` above is still how every producer binds **today**. In
parallel, ADR-0030's typed broadcast path exists for the board's own
entities: `0130_rt_v2_board_triggers.sql` attaches AFTER row triggers on
**lists, cards and boards** that `realtime.send` a private broadcast
envelope on `board:<board_id>:<version>` (the version read from
`realtime_topic_versions` with 0128's coalesce-1 semantics — a board
with no version row lives on topic `:1`). `0131_rt_v2_board_triggers_b.sql`
extends the same pattern to **card_tags, card_assignees, card_counters,
board_revisions** (full row + `rev` on the board topic; the composite
PK's envelope `id` is `card_id`, and the `revision` entity is the bump
itself), **board_access / board_team_access** (an id-only notice on the
board topic AND the workspace topic, per D2), and **tags /
team_members** (full row on the workspace topic).
`0132_rt_v2_workspace_triggers.sql` completes the workspace topic and
adds D3's counter:

- **`workspace_revisions`** (D3, the 0032 shape): one row per workspace,
  bumped by `bump_workspace_revision_*` triggers — named so they sort
  before the `rt_*` broadcasts — in the same transaction as every change
  that broadcasts on the workspace topic (workspaces, workspace_members,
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

- **`card_comments`** (entity `card_comment`) and **`board_messages`**
  (entity `board_message`): full row + `rev` on the board topic. The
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
  `user_id`, insert/update/delete), a member's OWN `workspace_members`
  rows (entity `workspace_member`, id is the workspace id — the
  composite-PK rule), and `workspace_invites` addressed to them (entity
  `workspace_invite`; create, revoke, and the accept-elsewhere
  transition — the invitee's email resolves to their profile, the #140
  parity). This is the database-layer replacement of the
  `notificationsStream` and `myMembershipWatch` producers.
- **A removal cannot revoke the personal topic**: it is keyed by the
  user's own uid, so the same transaction that rotates the
  workspace/board topics (0129) still lands the removal notice.
- **Silent paths** (documented in the migration): an invite whose email
  has no profile (pre-signup), an invite UPDATE that is not the accept
  transition, and a recipient whose profile is already gone.
- `workspaces` is NOT on the personal topic — the ADR assigns it to the
  workspace topic only.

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

## 4. Board stream: add a fold event

The fold keeps the per-connection snapshot in memory and applies event
batches without re-querying (`src/lib/board-fold.ts`, Phase 2b).

1. **`FoldEvent`** (`board-fold.ts`): add a variant carrying what the
   fold needs from the payload, e.g.
   `{ kind: 'widget-upsert'; row: WidgetRow }`.
2. **`FoldPlan` + `planFold`**: collect the variant, deduped by id, last
   write wins, deletes win over touches. Keep it **pure**. The module
   header says why: every ordering edge is unit-tested.
3. **`applyFold`**: apply the plan to the snapshot draft. Return `true`
   only when a full re-snapshot is the only correct answer. Never mutate
   a card the stream has already yielded in place — a changed card
   lands as a NEW object (`{ ...card }`), untouched ones keep their
   identities: the live wire re-serves the first-walk clone for any
   identity it has already walked, so an in-place change never repaints
   on a viewer (#243, L1 rule 6).
4. **Bind it** in `boardStream`:

   ```ts
   .on('postgres_changes',
       { event: '*', schema: 'public', table: 'widgets', filter: `board_id=eq.${id}` },
       (payload: { eventType: string; new: unknown; old: { id?: string } }) => {
         if (payload.eventType === 'DELETE') push({ kind: 'widget-delete', id: String(payload.old?.id) });
         else push({ kind: 'widget-upsert', row: payload.new as WidgetRow });
       })
   ```

5. **Tests** in `src/lib/board-fold.test.tsx`: the new event alone,
   mixed with deletes, and out of order.

Prefer, from best to worst:

- **Fold from the payload** (zero queries). Use this when the row is
  complete (`list-upsert`, `board-row`, `card-counter`).
- **`card-touch`** (one `CardView` fetch for that card). Use this when
  the card's joined view changed and the payload doesn't carry it.
- **`resync`** (a full five-query re-snapshot for **every** viewer). Use
  this only for visibility-shaping changes (`access`, `board-delete`,
  `vocabulary`). Every resync emits `sync_resync` telemetry with its
  trigger, and a spike means the canonical test is failing in
  production.

Chat (`board_messages`) and comments (`card_comments`) don't fold. They
set a dirty flag or collect card ids, and the stream re-reads just that
page into the `chat` / `commentPages` slices of `BoardTopicSnapshot`.
Timeline rows arrive as `newEvents` from `events` INSERTs, decoded
straight from the payload.

## 5. Re-snapshot producers

For `workspaceStream` / `boardsStream`, add a `.on(...)` with
`control.onChanged` and extend the loader (`loadWorkspaceDetail`,
`boardsSnapshot`). Any matching change re-reads the whole snapshot after
a 120 ms debounce. **Filter the binding.** An unfiltered binding here
re-snapshots every viewer on every matching change anywhere in the
project (audit A-32), and `scripts/check-realtime.mjs` (part of
`pnpm lint`) fails the build on it. There is no allow-list: if the table
has no column to scope by, add one in a migration first (0095 is the
pattern).

## 6. The client side

- Pages subscribe with `liveQuery(producer, '<name>')` (`@solidjs/router`),
  wrapped in `cachedStream(key, …)` so the cache refreshes on every yield.
  The engine (`createEngine` in `src/lib/sync/engine.ts`) merges each durable
  value. `merge` protects guarded entities, `ingest` feeds the entity
  store, and `echo` predicates retire pending ops.
- Engines keep converging when realtime silently dies. A durable poll
  (`POLL_MS = 20_000`) calls `refresh`. The board route's refresh is
  revision-gated: one tiny `getBoardRevision` read, then a full snapshot
  only if the revision moved.
- If a new snapshot field must survive local ops, extend the engine's
  `merge` / `clone` (`mergeBoardSnapshot` in `sync.ts`).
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
from section 4/5 retires it (15 s TTL otherwise). Never relay without a
durable binding behind it.

## 8. Verify

- `supabase start && supabase db reset`, then `pnpm dev:node` (workerd
  can't reach local realtime).
- Two browsers, two users. Make the change in one and watch the other
  update without a reload. Make it as an MCP agent too: agent writes
  produce the same echo.
- Workers / dev logs: `[boardStream …] folded N events — 0 card fetch`
  is the goal. A new `re-snapshotting` line per change means you
  reached for `resync`.
- `pnpm preflight`, then `pnpm preflight:full` (server tests on the
  local stack).

## Checklist

- [ ] Event routed to an existing producer (new channel ⇒ RFC)
- [ ] Table in `supabase_realtime`; filterable scope column (denormalize one if missing); `bump_board_revision` attached
- [ ] Binding filtered (`board_id=eq.` / `workspace_id=eq.` / `user_id=eq.` / `in.(…)`); if a DELETE must pass the filter and the column is not the PK, `REPLICA IDENTITY FULL`; unfiltered only as the named card-side exception, with an allow-list entry in `scripts/check-realtime.mjs`
- [ ] Board: `FoldEvent` + `planFold` + `applyFold` (pure) + binding + fold tests; no `resync` unless visibility changes
- [ ] Re-snapshot producers: loader extended; binding filtered
- [ ] Engine `merge`/`clone`/`ingest` updated if the snapshot shape grew
- [ ] Optional relay op backed by a durable echo
- [ ] Two-browser + agent write verified; logs show a fold, not a re-snapshot
