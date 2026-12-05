# RFC: Realtime transport v2 — typed broadcast events on one board topic and one workspace topic per viewer

**Type:** Decision  
**Status:** Accepted — maintainer accepted 2026-12-05 (comment on card #133); the design decisions are recorded in [ADR-0030](../decisions/0030-realtime-v2-design-decisions.md) · **Card:** #133 · **Author:** research agent (ASI1) · **Date:** 2026-12-04  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-04  
**Last verified:** 2026-12-05 — code citations checked 2026-12-04 and re-checked against the five producers on 2026-12-05 (ADR-0030's payload table); the spike was not run and is not an acceptance gate (ADR-0030, D7)  
**Describes:** target (the proposal); "Current state" describes current  
**Review trigger:** Supabase changes broadcast/quota behavior, or ADR-3 / ADR-10 / ADR-30 are superseded  
**Purpose:** Decide how realtime delivery moves from per-viewer Worker producers that re-yield snapshots to typed broadcast events consumed directly by the browser, within free-tier limits.

## Summary

Today a board viewer costs about **four** Realtime connections (three
server-side `live()` producers, each holding its own Supabase socket, plus one
browser socket that the browser channels share) against a free-tier ceiling of
**200 concurrent connections**, and
delivery re-yields whole snapshots instead of ADR-3's typed events. This RFC
proposes **Option A**: Supabase **Broadcast from Database** — row-level
triggers emit typed events (`{entity, id, op, row|patch, rev}`) onto two
private, RLS-authorized topics per viewer (`board:<id>`, `workspace:<id>`),
which the browser consumes directly on **one** socket. The Worker `live()`
producers retire; initial load stays server function + cache; offline catch-up
stays the revision cursor plus a "changes since N" read. This lifts the
connection ceiling about 4×, halves the per-change message count for cross-cutting
rows, and delivers events one network hop closer to the browser. The main
cost is a security one: topic authorization is checked at **join time**
(cached for the connection), not per message. Versioned topic names close that
gap (§ Topic versions). The maintainer agreed this direction on 2026-12-04 and
**accepted the RFC on 2026-12-05** (comment on card #133) without running the
spike: the spike is not a gate, and revocation plus reconnect catch-up are
proven by automated tests instead (ADR-0030, D7).

## Motivation (problem + evidence)

ADR-3 (`docs/decisions/0003-typed-row-events-on-scoped-topics.md`) locked
"typed row events on scoped topics; resync is a fallback" as the target and
is only **partial**: delivery is still `postgres_changes` into per-viewer
server producers that re-yield whole snapshots
(`docs/decisions/0003-typed-row-events-on-scoped-topics.md` lines 39–45).
ADR-10 estimates the resulting ceiling at ~25–30 concurrent viewers on the
free tier (`docs/decisions/0010-durable-objects-escape-hatch.md` lines 9–12)
and defers a Durable Objects hub until "the preview environment's connection
counters say so" (lines 24–25). Card #133 asks for this RFC.

The specific pains, all verified in code on 2026-12-04:

1. **Four connections per board viewer.** A board viewer holds three server
   producers — `boardStream` (`src/lib/boards/stream.ts`),
   `workspaceStream` (`src/lib/workspaces/streams.ts:20`),
   `notificationsStream` (`src/lib/notifications.ts:110`) — plus one
   browser socket (`browserClient()` is a single shared client,
   `src/lib/supabase-client.ts`) multiplexing three channels — presence (`src/lib/presence.ts:49`), workspace relay
   (`src/lib/workspace-relay.ts:30`), theme (`src/components/ThemeSync.tsx:53`).
   Each producer builds its own request-scoped Supabase client and channel
   (`createSupabaseRequestClient()` at `src/lib/boards/stream.ts`,
   `src/lib/workspaces/streams.ts:22`, `src/lib/notifications.ts:112`), so each holds
   its own server-side Realtime socket.
2. **RLS is re-checked per change per subscriber.** Postgres Changes
   authorizes every event against every subscriber
   ([Postgres Changes — Scaling](https://supabase.com/docs/guides/realtime/postgres-changes#scaling-postgres-changes),
   fetched 2026-12-04: "Realtime performs 100 authorization checks — one per
   user"), processed on a single thread, and compute add-ons don't help.
3. **Two of five producers re-fetch on every bound change.**
   `workspaceStream` re-runs `loadWorkspaceDetail` on any of its nine
   bindings (`src/lib/workspaces/streams.ts:41-125`) — a tag rename included
   (`src/lib/workspaces/streams.ts:83-86`), violating the canonical test.
   `boardsStream` (dashboard) re-snapshots on any bound change
   (`src/lib/boards/stream.ts`).
4. **ADR-3's typed events were never built end-to-end.** `boardStream` does
   fold row events in memory (`src/lib/board-fold.ts:31`,
   `src/lib/boards/stream.ts`) — but server-side, then re-yields the whole
   snapshot over the live wire; the browser never sees events.

## Goals / non-goals

**Goals**

- One board topic + one workspace topic per viewer (the L1 target,
  `docs/architecture/layers/l1-transport.md` lines 17–19), consumed directly
  by the browser.
- ADR-3's typed events `{entity, id, op, row|patch, rev}` reach the client and
  fold O(1) — the canonical test (one-row change updates every surface in one
  frame, no refetch) holds on the client.
- Free-tier headroom: fewer Realtime connections per viewer and per-change
  messages not worse than today.
- A migration that can stop at any phase without behavior change (expand →
  migrate → contract).
- Offline/reconnect behavior no worse than today (cache paint, outbox, the
  revision-gated poll as drift bound).

**Non-goals**

- No schema changes to domain tables (payloads are built from existing rows).
- No Durable Objects build (stays ADR-10's escape hatch).
- No change to the write path, outbox engine, or MCP ops.
- No change to presence / drag ghosts / op relay semantics (they stay
  ephemeral display hints; they ride the same socket, on their own channels).

## Current state (cite code)

Describes current. All citations opened 2026-12-04.

- **Server producers** (each a `live()` generator under the viewer's request
  event, each with its own Supabase socket carrying the caller's JWT):
  - `boardStream` (`src/lib/boards/stream.ts`) — 13 `postgres_changes` bindings
    scoped to the board or viewer (`src/lib/boards/stream.ts`); folds into an
    in-memory snapshot with an 80 ms debounce (`src/lib/boards/stream.ts`), a
    periodic resync every 20 batches (`src/lib/boards/stream.ts`), then re-yields
    the whole snapshot.
  - `boardsStream` (`src/lib/boards/stream.ts`, channel `boards:all` at :196) —
    dashboard; bindings built by `dashboardBindings`
    (`src/lib/realtime-scopes.ts`); full re-snapshot on any change.
  - `workspaceStream` (`src/lib/workspaces/streams.ts:20`, channel
    `ws-delta:<workspaceId>` at :40) — nine workspace-scoped bindings; full
    `loadWorkspaceDetail` re-fetch per change.
  - `myMembershipWatch` (`src/lib/workspaces/streams.ts:172`, channel at :192) — the
    viewer's own membership rows.
  - `notificationsStream` (`src/lib/notifications.ts:110`, channel at :122) —
    the viewer's inbox.
- **Browser channels**: presence + drag/op relay
  (`src/lib/presence.ts:49`), workspace op relay
  (`src/lib/workspace-relay.ts:30`), theme sync
  (`src/components/ThemeSync.tsx:53`), and the tag page's own feed channel
  (`src/routes/w/[workspaceId]/tags/[tagId].tsx:253`, the L1 rule-4 violation
  listed in `docs/architecture/layers/l1-transport.md` line 104).
- **Scoping is enforced**: every binding carries a server-side filter
  (`src/lib/realtime-scopes.ts:1-11`; `pnpm lint` runs
  `scripts/check-realtime.mjs`, `package.json:23`), and the join tables got
  trigger-maintained scope columns in `supabase/migrations/0095_realtime_workspace_scope.sql`.
- **Reconnect contract**: every connection yields the current snapshot first
  (`src/lib/boards/stream.ts`); the client adds a 20 s revision-gated poll
  (`POLL_MS`, `src/lib/sync/engine.ts`) and best-effort refreshes
  (`src/lib/sync/engine.ts`).
- **Revision cursor**: `board_revisions` bumps transactionally on every
  board-scoped change (`supabase/migrations/0032_board_revisions.sql`), read
  cheaply by `getBoardRevision` (`src/lib/boards/read.ts`). The events log
  (ADR-4, `supabase/migrations/0075_events_table.sql`) records every mutation.
- **The fold is pure and portable**: `src/lib/board-fold.ts` translates row
  events into `FoldEvent`s and applies them without I/O
  (`src/lib/board-fold.ts:31`) — it runs inside the producer today and can run
  in the browser unchanged.
- **Access predicates exist as reusable functions**:
  `public.user_board_access(p_board_id)` (security definer, stable;
  `supabase/migrations/0023_teams_org_numbers_workspace.sql:241`) and
  `public.user_workspace_role(p_workspace_id)` (used by the workspace RLS
  policies, `supabase/migrations/0004_workspaces.sql:185-193`).

## Proposal — Option A: Broadcast from Database onto two private topics per viewer

### Data model (tables, RLS, events)

**Topics** (no new domain tables; `realtime.messages` is Supabase-owned and
RLS-governed):

- `board:<boardId>` — board-scoped rows (`lists`, `cards`, `boards`,
  `card_tags`, `card_assignees`, `card_comments`, `card_counters`,
  `board_messages`, `events`, `board_revisions`).
- `workspace:<workspaceId>` — workspace-shaped rows (`workspaces`,
  `workspace_members`, `workspace_invites`, `teams`, `team_members`,
  `board_access`, `board_team_access`, `boards`, `tags`).
- Personal topics keep their shapes (`inbox:<userId>`, `theme:<userId>`,
  memberships) as extra channels on the same socket — the "one board + one
  workspace topic" target is about the **data** plane.

**Typed event envelope** — one JSON payload per changed row, sent by a
trigger via `realtime.send()` ([Broadcast — from the Database](https://supabase.com/docs/guides/realtime/broadcast#broadcast-from-the-database),
fetched 2026-12-04), with the event name set to the op:

```
{ entity: 'card', id: '<uuid>', op: 'insert'|'update'|'delete',
  row?: <full new row>, patch?: <changed columns>, rev: <topic revision> }
```

`realtime.send()` is chosen over the `realtime.broadcast_changes()` helper so
the payload is our typed envelope (with the revision) rather than the
helper's raw-change shape; the exact client-side nesting of a `send()` payload
is **unverified** — the client-decode card confirms it (the spike decoder
already accepts both nestings, `src/lib/rt/envelope.ts:59-61`). Payloads are
row-sized (well under the 256 KB free-tier broadcast limit;
[Realtime limits](https://supabase.com/docs/guides/realtime/limits), fetched
2026-12-04).

**Triggers** — one `SECURITY DEFINER` plpgsql function per topic shape
(board-scoped, workspace-scoped), with per-table `AFTER … FOR EACH ROW`
triggers. Two hard requirements:

- **Best-effort, never fail the mutation**: the realtime partition for today
  is created by the first client connection of the day, and a
  `realtime.send()` insert with no partition logs
  `WarnSendingBroadcastMessage` and fails
  ([Broadcast — how it works](https://supabase.com/docs/guides/realtime/broadcast#trigger-broadcast-messages-from-your-database),
  fetched 2026-12-04). The function wraps the send in an exception block —
  a missed broadcast heals through the revision poll (the same principle as
  activity rows, `supabase/migrations/0032_board_revisions.sql` lines 8–10).
- **Revision in the envelope**: the broadcast trigger is named to fire after
  the `board_revisions` bump trigger in the same transaction, and reads the
  new revision from it. Workspace-topic events carry the workspace revision
  only if the maintainer approves one (§ Open questions); until then they
  carry the event timestamp and catch-up re-snapshots.

**RLS on `realtime.messages`** (Realtime Authorization;
[the authorization guide](https://supabase.com/docs/guides/realtime/authorization),
fetched 2026-12-04):

- `for select to authenticated` — receive/join, gated by the topic:
  `board:<id>` requires `public.user_board_access(<id>) is not null`;
  `workspace:<id>` requires
  `public.user_workspace_role(<id>) is not null`. Both reuse the same
  security-definer predicates the domain tables already trust.
- `for insert to authenticated` — send, needed only for the browser's
  ephemeral channels (op relay, drag ghosts, presence) that keep broadcasting
  on these topics; scoped the same way, `extension in ('broadcast','presence')`.
- The `realtime` schema is locked: policies are allowed, but never
  `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY` (RLS is already
  on; the statement fails and aborts the migration) — per the caution on the
  authorization page (fetched 2026-12-04).
- "Allow public access" must be disabled in Realtime settings to enforce
  private channels (same page). Whether Orbit's projects have it disabled is
  **unverified** — a precondition the maintainer confirms on both projects.
  Turning it off also requires every existing browser channel to be private
  first, so it comes after the topic-auth card.

**One entity rides one topic** (the design rule that halves cross-cutting
messages): a `tags` rename ships on `workspace:<id>` only; the board page
folds it because the board's fold consumes the workspace topic for
vocabulary rows. Today the same rename wakes both `boardStream`'s and
`workspaceStream`'s `tags` bindings (`src/lib/boards/stream.ts`,
`src/lib/workspaces/streams.ts:83-86`).

### Topic versions (revocation)

Authorization on `realtime.messages` is cached per connection, so a policy
change alone does not stop delivery to a client that already joined, and the
server cannot make a client send a new token. The topic name therefore carries
a version: `board:<id>:<version>` and `workspace:<id>:<version>`.

- Any change that removes someone's access (membership removal or role
  change, board or team access removal, access-policy change) raises the
  version **in the same transaction**.
- The broadcast triggers publish to the current version only. The policy
  admits a join only for the current version, and only with access.
- A `rotate` notice with no data is sent on the old topic. Remaining members
  read the new version through RLS and rejoin; the removed user is refused.
  A client that ignores the notice just stops receiving.
- Cost: one version column per scope and a burst of rejoins on revocation,
  bounded by the join-rate limit. Granting access does not raise the version.

This is proven by automated tests, not the spike (ADR-0030, D7): a removed
member receives zero events after the commit, with a client that ignores
`rotate` included in the test.

### API surface (server fns, MCP ops)

- **No new write APIs.** Triggers fire for every writer — server functions,
  MCP (`mcp_exec`, `supabase/migrations/0097_error_catalogue.sql`), direct SQL
  — the same parity `board_revisions` already has.
- **New read**: `changesSinceBoard(boardId, rev)` — returns the events-log
  rows past `rev` plus the current rows for changed ids, RLS-scoped by the
  caller's JWT, powering "changes since N" catch-up. A workspace equivalent
  is deferred with the workspace-revision question.
- **Server functions unchanged** for initial load: the snapshot reads stay
  (`src/lib/boards/read.ts`), so SSR, cache paint, and the offline shell
  are untouched.
- **MCP surface unchanged.** No tool descriptions change.

### Client (store entities, selectors, views)

- A new L1 module, `src/lib/rt-topics.ts` (new), joins the two private
  channels on the existing browser client
  (`browserClient()`, `src/lib/supabase-client.ts`), after
  `supabase.realtime.setAuth()` — private channels require the token
  ([Subscribing to database changes](https://supabase.com/docs/guides/realtime/subscribing-to-database-changes),
  fetched 2026-12-04). All channels multiplex over **one** WebSocket
  (free tier allows 100 channels per connection;
  [Realtime limits](https://supabase.com/docs/guides/realtime/limits)).
- A decoder turns broadcast payloads into the existing `FoldEvent` shapes and
  feeds `src/lib/board-fold.ts` **in the browser** — the fold is pure and
  already unit-tested; this is the single biggest code reuse in the RFC.
  Views keep reading snapshot slices produced by the fold, so
  `docs/architecture/ui-data.md` wiring is unchanged.
- The sync engine (`src/lib/sync/engine.ts`) keeps its contract: its source becomes
  a local event-driven generator that yields the folded snapshot after each
  batch (same shape the engine consumes today via the replayable wrapper,
  `src/lib/sync/engine.ts`). Guards, echo retirement, ACK paths, and the
  outbox are untouched.
- Per-surface: the board page drops `boardStream`; the workspace/dashboard
  surfaces fold from the workspace topic; the inbox consumes a personal
  topic; the tag page drops its own channel
  (`src/routes/w/[workspaceId]/tags/[tagId].tsx:253`) and folds the same
  events.

### Network & failure behaviour

| State           | Behaviour (no worse than today)                                                                                                                                                                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Online, fast    | Cache paints immediately; snapshot request fills; events fold O(1). No server debounce on the path (the 80 ms burst debounce at `src/lib/boards/stream.ts` moves client-side, so latency is not added back).                                                           |
| Online, slow    | Same as today: cache-first, navigations time out to the cached shell.                                                                                                                                                                                                  |
| Offline         | Cache reads; outbox queues; events stop. No change (`src/lib/sync/engine.ts`).                                                                                                                                                                                         |
| Reconnecting    | Socket reconnects → channel re-joins (policy re-checked at join) → replay recent messages (Broadcast Replay: `since` + `limit ≤ 25`, 72 h retention; [limits](https://supabase.com/docs/guides/realtime/limits)) → revision check → `changesSinceBoard` fills any gap. |
| Session expired | Same as today: queued writes kept, sign-in prompt, drain.                                                                                                                                                                                                              |

Failure modes: a swallowed `realtime.send()` error costs one drift beat
(healed by the rev poll); a rejected join surfaces as the existing denied /
read-only states (never a silent nothing — the loud-`system`-error lesson,
`src/lib/boards/stream.ts`, carries into the decode module); a dropped
channel falls back to the durable poll (`src/lib/sync/engine.ts`).

## Alternatives considered

### Option B — a Durable Object hub per workspace (ADR-10's escape hatch)

One DO per workspace subscribes to `postgres_changes` once and fans typed
events out to connected browsers over Cloudflare WebSockets.

- **Connections**: Supabase sees ~one socket per workspace-with-viewers;
  browsers connect to Cloudflare, not Supabase. Effectively removes the
  Supabase connection ceiling.
- **Free tier**: verified against
  [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
  (fetched 2026-12-04): SQLite-backed DOs run on the Workers Free plan;
  100,000 requests/day; 13,000 GB-s/day (about 28 object-hours at 128 MB);
  incoming WebSocket messages bill at a 20:1 ratio. There is no charge for the
  number of objects. **But** this design has each object hold an outbound
  socket to Supabase, and
  [outgoing WebSockets do not hibernate](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
  (fetched 2026-12-04), so duration is billed while it is connected: one
  workspace connected all day would use most of the daily allowance. It is
  also a new runtime component (DO migrations, observability, deploy wiring).
- **RLS/security**: per-subscriber Postgres-Changes checks remain (one per
  DO — cheap), but the DO must itself authorize each browser join against
  the viewer's JWT; that logic is new code we own, replacing a database gate.
- **Latency**: potentially the best (no Supabase Realtime hop after
  `postgres_changes`), **unverified**.
- **Verdict**: keep as the escape hatch exactly as ADR-10 decides — "do not
  build it now" (`docs/decisions/0010-durable-objects-escape-hatch.md`
  lines 24–25). Option A buys most of the headroom for a fraction of the code;
  B remains available later because A keeps L1 swappable
  (`docs/architecture/layers/l1-transport.md` lines 89–91).

### Option C — keep `live()`, fix filters only

This is the status quo after #126/0095: `pnpm check:realtime`
(`package.json:23`) already enforces scoped bindings
(`src/lib/realtime-scopes.ts:1-11`). It costs nothing more, but the
connection count (4/viewer), the per-change-per-subscriber RLS cost, the
snapshot re-yield shape, and the connection ceiling all stay. It does not
implement ADR-3 and does not lift the constraint this RFC exists to remove.
**Rejected** as the plan of record; it remains the fallback if the v2 rollout
fails in practice.

### Comparison

Per board viewer, current code vs options (limits from
[Realtime limits](https://supabase.com/docs/guides/realtime/limits) and
[Peak Connections](https://supabase.com/docs/guides/platform/manage-your-usage/realtime-peak-connections),
both fetched 2026-12-04; every server-side socket counts toward the project's
200-connection quota):

| Dimension                             | Current (`live()` producers)                                               | A — Broadcast topics                                        | B — DO hub                                        | C — filters only             |
| ------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------- | ---------------------------- |
| Supabase connections per board viewer | 4 (3 producers + 1 browser)                                                | **1** (browser; all channels multiplex)                     | ~0 browser + ~1 per workspace (DO)                | 6                            |
| Viewer ceiling (200-conn free quota)  | ~50 by connections                                                         | ~200 by connections; message-rate becomes the binding limit | ~200+ (Supabase side ~flat)                       | ~50                          |
| RLS cost per change                   | per change **× per subscriber** (single-threaded)                          | **once at join**, cached for the connection                 | per change × per DO                               | per change × per subscriber  |
| Access revocation                     | next event re-checks RLS                                                   | new topic version (§ Topic versions), unproven              | DO-enforced, new code                             | next event re-checks         |
| Latency path                          | WAL → Realtime → Worker → fold → snapshot over live wire (+80 ms debounce) | WAL → `realtime.messages` → Realtime → **browser**          | WAL → Realtime → DO → browser                     | unchanged                    |
| Messages/sec (100 free, project-wide) | ~1 per change per viewer, ×2 for cross-cutting rows                        | ~1 per change per viewer, **×1** (one-entity-one-topic)     | similar; DO-side batching possible                | ~1 per change per viewer, ×2 |
| Offline catch-up                      | rev poll (20 s) + reconnect snapshot                                       | rev poll + replay (72 h, ≤25) + `changesSinceBoard`         | must be built in the DO                           | rev poll                     |
| New moving parts                      | —                                                                          | 2 policies + triggers + client decode (no new infra)        | DO class, migrations, hibernation, deploy changes | —                            |
| Migration risk                        | —                                                                          | moderate; flag-gated per surface                            | high (new runtime)                                | none                         |
| Implements ADR-3                      | partial (server-side fold only)                                            | **yes, end to end**                                         | yes                                               | no                           |

## Security & isolation review

- **RLS stays the only gate.** A viewer joining `board:<id>` without access is
  denied by the `realtime.messages` policy — `user_board_access` /
  `user_workspace_role` are the same predicates the tables' own policies
  trust (`supabase/migrations/0007_boards_select_owner.sql:15-19`,
  `supabase/migrations/0004_workspaces.sql:185-193`). No client-held state
  authorizes anything.
- **Authorization is join-time, not per-message.** Realtime evaluates the
  `realtime.messages` policy once per join and caches it for the connection;
  without more, a removed member would keep receiving events until their
  token expires
  ([Authorization — updating RLS policies](https://supabase.com/docs/guides/realtime/authorization#updating-rls-policies),
  fetched 2026-12-04). Refreshing the token from the server is not an option:
  only the client sends a new one. § Topic versions closes this instead.
- **Payload discipline**: broadcast payloads contain real row content and
  persist in `realtime.messages` for up to ~3 days
  ([Broadcast from the Database](https://supabase.com/docs/guides/realtime/broadcast#broadcast-from-the-database)),
  readable through the same topic policy by anyone currently authorized —
  including Replay. This is the same content the same policy exposes live;
  no widening. Never send secret-shaped columns; the envelope carries domain
  rows only.
- **Topic names** are built from validated UUIDs; a client asking for
  another topic is answered by the policy, not by client code.
- **MCP tokens** never touch these topics (they authorize `mcp_exec`, not
  Realtime), so agent scope isolation is unchanged. The `realtime` schema is
  locked down by Supabase; migrations only manage policies.

## Performance budget & measurement plan

**Status: Accepted — the spike was not run and is not a gate (ADR-0030,
D7).** The table below stays as the thresholds the implementation checks
after deploy, via observability, not as an acceptance gate. Revocation
(row 5) and reconnect catch-up (row 7) are proven by automated tests
instead. Current baselines (echo p95, resync counts) come from the existing
taxonomy (`docs/runbooks/observability.md` line 51); no current latency
numbers are claimed here.

**Spike scope** (one branch, no product-surface changes; deploy to preview
behind `?rt=1`):

1. The two `realtime.messages` policies and a `cards` UPDATE trigger emitting
   the typed envelope to `board:<id>`.
2. A hidden route that joins the private topic and logs
   `rt_event_latency` (ms from the mutating server fn's ACK to the handler)
   plus PostHog capture, reusing the taxonomy's naming scheme
   (`docs/runbooks/observability.md`).
3. A load script: N headless browser tabs as concurrent viewers on one board
   (N = 25), a driver performing M card-title mutations/sec through the real
   write path (M = 2 sustained, plus a 10-change burst).

**Measure and pass/fail:**

| #   | Metric                                                                                                                        | Pass                                                                                 | Fail                                                                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| 1   | Realtime peak connections at 25 viewers (project usage page)                                                                  | ≤ 30                                                                                 | > 40 (multiplexing not happening)                                                |
| 2   | `rt_event_latency` p50 / p95 at 25 viewers                                                                                    | ≤ 100 ms / ≤ 400 ms                                                                  | p95 > 400 ms or worse than the `postgres_changes` baseline measured the same way |
| 3   | Sustained message rate at 25 viewers, 2 changes/sec, and during the burst                                                     | < 75/sec (25% headroom under the 100/sec free limit), no `tenant_events` disconnects | any `tenant_events` disconnect; sustained > 75/sec                               |
| 4   | 25 simultaneous joins (policy on `realtime.messages` active)                                                                  | all joined, p95 join ≤ 2 s, no `too_many_joins`                                      | joins refused or p95 > 5 s (policy too heavy — index it)                         |
| 5   | Revocation: remove a member mid-session, count events they receive after the commit, also with a client that ignores `rotate` | 0 events; remaining members receiving again ≤ 5 s                                    | any event after the commit                                                       |
| 6   | Trigger overhead: mutating server fn p95 with vs without trigger                                                              | ≤ +5 ms                                                                              | > +10 ms                                                                         |
| 7   | Reconnect catch-up: kill the socket mid-burst, verify board converges                                                         | converges ≤ 10 s via replay + `changesSinceBoard`, revision gap closed               | missed events with no heal                                                       |

Budget note: per-change messages halve for cross-cutting rows
(one-entity-one-topic), so the 100 msg/s project limit binds at roughly the
same viewer counts as today — the spike's row 3 confirms it rather than
assuming improvement.

## Migration & rollout (expand → migrate → contract) and rollback

Expand and migrate are flag-gated per the flags standard
(`docs/standards/feature-flags-and-ui-playground.md`): one flag,
`rt_v2_board`, then `rt_v2_workspace`. New migrations only (never edit a
merged one). Rollback at any phase = flag off; producers stay alive until
contract.

**Card-sized breakdown with dependencies** (sizes per
`docs/process/README.md` §4):

| #   | Card                                                                                                                                                                                                              | Size | Depends on                                                                                                               |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Spike**: run § Performance budget on preview, record numbers on the card                                                                                                                                        | M    | — (no longer an acceptance gate — ADR-0030, D7; rows 5 and 7 become automated tests, the rest post-deploy observability) |
| 2   | **Topic auth**: `realtime.messages` policies + pgTAP tests + private-join helper; confirm "Allow public access" is off on both projects                                                                           | M    | —                                                                                                                        |
| 3   | **Board topic triggers**: envelope + per-table triggers + revision ordering + exception-guard; pgTAP (trigger fires, never fails mutation)                                                                        | M    | 2                                                                                                                        |
| 4   | **Client decode**: `src/lib/rt-topics.ts` (new), decode → fold in browser, engine source swap behind `rt_v2_board`; unit + Playwright                                                                             | L    | 2, 3                                                                                                                     |
| 5   | **Board surface migration**: board page flips to events; `boardStream` unused while flag on; preview video + telemetry                                                                                            | M    | 4                                                                                                                        |
| 6   | **Workspace topic triggers** (+ workspace revision — decided yes, ADR-0030 D3)                                                                                                                                    | M    | 2                                                                                                                        |
| 7   | **Workspace + dashboard migration**: `workspaceStream`, `boardsStream`, `myMembershipWatch` fold from the workspace topic                                                                                         | L    | 4, 6                                                                                                                     |
| 8   | **Inbox + tag page**: personal inbox topic; tag page drops its channel (`src/routes/w/[workspaceId]/tags/[tagId].tsx:253`)                                                                                        | M    | 4                                                                                                                        |
| 9   | **Contract**: remove the five producers and old bindings, update `scripts/check-realtime.mjs`, ADR-3/ADR-10 implementation status, L1 violations table, overview sequences, `docs/guides/add-a-realtime-event.md` | M    | 5, 7, 8 verified                                                                                                         |

Docs impact per implementation card (same PR as the code, per
`docs/standards/documentation.md` §4 rule 3): `docs/architecture/layers/l1-transport.md`
(remove the fixed violation rows), `docs/architecture/overview.md` (Part 1
sequences), ADR-3/ADR-10 status, `docs/runbooks/observability.md` (new
events `rt_event_latency`, `rt_join_ms`, and a `sync_resync` trigger value
for rev-gap heals).

## Recommendation

Adopt **Option A** (accepted 2026-12-05, ADR-0030): it implements ADR-3 end to end,
cuts each board viewer from four Realtime connections to one (free-tier ceiling
by connections ~50 → ~200 viewers, with the 100 msg/s rate becoming the binding limit),
halves cross-cutting message volume, and removes the Worker hop from the
delivery path — all with policies, triggers, and client code, no new
infrastructure. Its one real cost, join-time authorization, is handled by
versioned topics and is proven by automated tests (D7). Keep Option B as ADR-10's escape hatch and
Option C as the fallback if the v2 rollout fails in practice.

## Open questions

Answered by the maintainer on 2026-12-04:

1. **Revocation:** versioned topic names (§ Topic versions).
2. **Envelope:** our own `realtime.send()` payload.
3. **Workspace revision:** deferred until card 7 — **now decided: yes**
   (ADR-0030, D3).
4. **Trigger coalescing:** only if spike row 3 fails.
5. **Inbox and theme channels:** a follow-up.
6. **Spike environment:** the preview project.
7. **"Allow public access":** turned off on both projects only after every
   channel is private. Making the browser channels private comes before
   card 2. The server producers also join public channels, so the setting
   stays on until they are private or removed (card 9).

Answered by the maintainer on 2026-12-05 (recorded in ADR-0030):

8. **Data topics are receive-only for browsers**; presence and op relay
   stay on their own topics (D1).
9. **Payload width:** id-only notices for the tables narrower than their
   topic — `boards`, `board_access`, `board_team_access`,
   `workspace_invites`, `notifications` (D2).
10. **Board change log:** the events table is card #280's replay source (D4).
11. **Presence and relay topics version** like the data topics (D5).
12. **The tag page's channel is replaced** by an id-less feed-changed notice
    on the workspace topic (D6).
13. **The spike is not a gate**; revocation and reconnect are proven by
    automated tests (D7).
14. **Flags** `rt_v2_board` / `rt_v2_workspace` (default off) stay until the
    contract card #296 (D8).

## Decision (filled when accepted → becomes ADR-NNNN)

Accepted 2026-12-05: **Option A** with versioned topics, without the spike.
The full set of accepted design decisions — receive-only data topics, the
id-only notice rule and the per-table payload table, the workspace revision
counter, the replay source, presence/relay versioning, the tag-page notice,
the test-based spike obligations, and the flag plan — is recorded in
[ADR-0030](../decisions/0030-realtime-v2-design-decisions.md), which ADR-3
and ADR-10 point to for delivery.
