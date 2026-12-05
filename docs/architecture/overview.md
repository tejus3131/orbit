# Orbit architecture

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-01  
**Describes:** current + target — [Part 1](#part-1--current-state) is current (how the code works today), [Part 2](#part-2--target) is target (where it is going), and [Part 3](#part-3--phase-status) is the status of getting from one to the other  
**Review trigger:** structural code, schema, or deployment change; a phase changes status; every 6 months  
**Purpose:** The contract every change is reviewed against, and an honest account of how far the code meets it.

This document has three parts, and they must not be mixed:

1. **Current state.** How the system works today, checked against the code
   on 2026-12-01. Every claim cites a path. When a PR changes one of these
   flows, it updates this part.
2. **Target.** The locked architecture: five principles, the layer model,
   the canonical test, the decisions. Structural changes must not
   contradict it. Changing it takes a new ADR.
3. **Phase status.** The one roadmap table for getting from 1 to 2. It
   replaces the separate phase tables that used to live here and in
   `performance.md`.

Companion docs: the per-layer contracts in [`layers/`](./layers/), the
decisions in [`decisions/README.md`](../decisions/README.md) (an index of `decisions/`), the pipeline
in [`ci-cd.md`](../runbooks/ci-cd.md), the telemetry contract in
[`observability.md`](../runbooks/observability.md), the speed checklist
[`performance-rules.md`](../standards/performance-rules.md), the read-path rationale
and budgets in [`performance.md`](./performance.md), and the flag and
developer-playground contract in
[`feature-flags-and-ui-playground.md`](../standards/feature-flags-and-ui-playground.md).

---

## Part 1 — Current state

_Describes: current. Verified against the code on 2026-12-01._

### Where things live today

| Concern               | Where it is today                                                                                                                                                                                                                                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema, RLS, triggers | `supabase/migrations/` (86 files). Events log: `0075`–`0079`. Counters: `0074`. Revisions: `0032`.                                                                                                                                                                                                                                             |
| Web reads and writes  | `'use server'` functions in `src/lib/boards/` (split by domain, card #137) and `src/lib/workspaces/` (split by domain, card #137), plus `teams.ts`, `tags.ts`, `notifications.ts`, `profile.ts`. Mutations write tables directly under the caller's JWT.                                                                                       |
| Realtime              | Five server `live()` producers (below), each with its own Supabase `postgres_changes` channel, plus browser-side channels for presence, relays, theme and the tag feed.                                                                                                                                                                        |
| Client store          | `src/lib/entity-store.ts` holds **tags and `card_tags` links only**. Everything else reaches views as snapshot slices (`BoardSnapshot`, `WorkspaceDetail`) through the sync engine.                                                                                                                                                            |
| Write path            | The outbox engine, `src/lib/sync/` (split by domain, card #137), with op registries `src/lib/board-ops.ts` and `src/lib/workspace-ops.ts`. The outbox is in memory only.                                                                                                                                                                       |
| Cache                 | `src/lib/cache.ts`: IndexedDB, 300 entries, 7-day TTL. View-shaped keys (`board:`, `board-chat:`, `ws-detail:`), except tags (`tag:${id}`).                                                                                                                                                                                                    |
| MCP                   | `supabase/functions/mcp/index.ts` (Deno edge function; split by area in #137 — HTTP entry `http.ts`, tool registry `tools.ts` + `tools/` slices, OAuth `oauth.ts`, rate limiting `ratelimit.ts`, telemetry `telemetry.ts`, shared helpers `helpers.ts`) → `public.mcp_exec`, last defined in `supabase/migrations/0085_rebrand_orbit.sql:181`. |
| Views                 | Routes in `src/routes/`, panels in `src/components/board/`. The board route is a 195-line wiring file (card #137: helpers + panels in `src/components/board/route/`); the card drawer is split into `src/components/board/card-drawer/` panels (#137).                                                                                         |
| Observability         | `src/lib/perf.ts` (marks), `src/lib/telemetry.ts` (PostHog sink), `src/components/PerfPanel.tsx` (`?perf=1`), MCP capture in `supabase/functions/mcp/telemetry.ts`.                                                                                                                                                                            |

### Sequence: a page read (opening a board)

1. The board route (`src/routes/b/[boardId].tsx`) creates the board engine
   (`createBoardEngine`, in `src/components/board/route/create-board-sync.ts`). Its source is
   `cachedStream('board:<id>', () => boardLive(id))` (`src/lib/cache.ts:274`):
   if IndexedDB holds the board, the view paints from it at once.
   Behind the `rt_v2_board` flag (ADR-0030, card #289), the engine pulls
   the v2 transport source instead (`create-board-rt-source.ts`): the
   initial snapshot is the same server fetch, then the board topic
   (joined through the rt v2 transport module, `src/lib/rt/connection.ts`)
   delivers the changes, decoded into the SAME fold vocabulary and merged
   by the SAME engine. The `boardStream` producer keeps running either
   way — the drawer's composite slices (timeline, comment pages, chat)
   still consume it.
2. `boardLive` is `liveQuery(boardStream, 'board')`, which starts the
   server producer `boardStream` (`src/lib/boards/stream.ts`) under the
   caller's JWT. The producer:
   - checks the session (`auth.getUser()`), then reads the board's
     `workspace_id` so it can filter the `tags` binding;
   - opens one Supabase channel, `board:<id>`, with `postgres_changes`
     bindings on `lists`, `cards`, `boards`, `board_access`,
     `board_team_access`, `team_members`, `card_assignees`, `card_tags`,
     `tags`, `card_comments`, `events`, `board_messages`, `card_counters`
     and `board_revisions`;
   - runs `snapshot()` (`src/lib/boards/read.ts`): five parallel reads
     (board, lists, cards, revision, access), then the dependent reads;
   - yields the `BoardSnapshot`.
3. The engine merges the snapshot into its view and writes it to the
   cache. The entity store ingests the snapshot's tags and `card_tags`
   rows (`entities.ingestBoardSnapshot`).
4. Components render from the engine's view (snapshot slices) and resolve
   tag names through entity-store selectors.
5. In the background, the route opens `workspaceStream` (the roster and
   access for the settings drawer, `src/components/board/route/create-workspace-sync.ts`), the
   board presence channel and the workspace relay. A 20s revision-gated
   poll (`POLL_MS`, `src/lib/sync/engine.ts`) backs up realtime.

### Sequence: a mutation (the outbox)

1. A user action builds an op from the registry (`src/lib/board-ops.ts`)
   and hands it to the engine (`src/lib/sync/engine.ts`).
2. The engine applies the op to the local view at once and records its
   guards (the entities it touched). Incoming snapshots don't overwrite
   guarded entities while the op is in flight.
3. The route relays the op to other viewers over the board presence
   channel (`presence.broadcastOp`, `src/lib/presence.ts:141`). Peers apply
   it as a _provisional_ op. They never trust it, and it reverts if no echo
   arrives.
4. The op's `send()` calls a server function, for example `updateCard`
   (`src/lib/boards/cards.ts`). The server function writes tables directly
   with several sequential calls: the card row, then delete and re-insert
   of `card_assignees` and `card_tags`, event logging and notifications.
   It does **not** call a per-op database function. The call resolving is
   the ACK.
5. Triggers bump `board_revisions`, write `events` rows and maintain
   `card_counters` in the same transaction.
6. Every open `boardStream` receives the `postgres_changes` rows, folds
   them into its in-memory snapshot (`src/lib/board-fold.ts`, no
   re-query), and yields the new snapshot. When the author's engine sees
   its change in that snapshot (the echo), it retires the op.
7. On failure or timeout (`ACK_TIMEOUT_MS`, 10s), the op is marked failed,
   the view re-merges without its guard, and a toast names the error
   (`src/components/board/FailureToasts.tsx`).

### Sequence: realtime delivery

There are no shared topics yet. Every viewer gets their own server
producers, and each producer holds its own Supabase socket subscribed to
`postgres_changes`, so RLS is checked per change per subscriber.

| Producer / channel         | Where                                             | What it binds                                                                                                                                                                                 | How it delivers                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boardStream`              | `src/lib/boards/stream.ts`                        | The board's tables (above). `team_members` binds the viewer's own rows; the card-side join tables bind **unfiltered** (L1 rule 3's named exception).                                          | Folds row events in memory; re-yields the whole snapshot. Access changes → `resync`. Behind `rt_v2_board` (ADR-0030, card #289) the BOARD slice of this producer is no longer consumed by the board engine — its composite slices still are, and the board engine reads the v2 board topic through the transport module instead. |
| `boardsStream` (dashboard) | `src/lib/boards/stream.ts`                        | The viewer's workspaces' `boards`, `board_access`, `teams`, `board_team_access`; own `workspace_members` and `team_members` rows (built by `dashboardBindings`, `src/lib/realtime-scopes.ts`) | Any matching change → full re-snapshot of the viewer's boards                                                                                                                                                                                                                                                                    |
| `workspaceStream`          | `src/lib/workspaces/streams.ts:20`                | Workspace-filtered members, invites, tags, teams, boards; `board_access`, `team_members`, `board_team_access` scoped by the `workspace_id` 0095 denormalized onto them                        | Any change → full `loadWorkspaceDetail` re-fetch (120ms debounce)                                                                                                                                                                                                                                                                |
| `myMembershipWatch`        | `src/lib/workspaces/streams.ts:172`               | The viewer's `workspace_members` rows; `workspaces` UPDATE for the viewer's workspaces (`in`-chunked)                                                                                         | Signals `removed` / `changed`                                                                                                                                                                                                                                                                                                    |
| `notificationsStream`      | `src/lib/notifications.ts:109`                    | The viewer's notifications                                                                                                                                                                    | Re-yields the inbox                                                                                                                                                                                                                                                                                                              |
| Browser: board presence    | `src/lib/presence.ts:49`                          | Presence + broadcast (drag ghosts, op relay)                                                                                                                                                  | Display hints only                                                                                                                                                                                                                                                                                                               |
| Browser: workspace relay   | `src/lib/workspace-relay.ts:30`                   | Broadcast of workspace ops                                                                                                                                                                    | Provisional ops                                                                                                                                                                                                                                                                                                                  |
| Browser: theme sync        | `src/components/ThemeSync.tsx:53`                 | The viewer's profile row                                                                                                                                                                      | Applies the theme                                                                                                                                                                                                                                                                                                                |
| Browser: tag feed          | `src/routes/w/[workspaceId]/tags/[tagId].tsx:241` | `board_messages`, `card_comments` (workspace-scoped), `card_tags` (this tag)                                                                                                                  | Any change → debounced (500ms) re-fetch of the feed window                                                                                                                                                                                                                                                                       |

A signed-in viewer on a board page holds **3 server producers**
(`boardStream`, `workspaceStream`, `notificationsStream` from the header
bell in `src/App.tsx`) and **3 browser channels** (presence, workspace
relay, theme): 6 realtime connections against a target of 2. On the
dashboard it's `boardsStream`, `myMembershipWatch` and
`notificationsStream`, plus the relay and theme channels.

### Sequence: an MCP request

1. An MCP client POSTs a JSON-RPC message to the edge function
   (`supabase/functions/mcp/index.ts`) with `Authorization: Bearer orb_…`.
   OAuth discovery, client registration and the token exchange are served
   by the same function (`oauthDiscovery`, `oauthRegister`,
   `oauthTokenExchange`). The consent screen is the app's
   `src/routes/mcp/authorize.tsx`.
2. The function hashes the token (`sha256Hex`) and looks it up in
   `api_tokens` with a **secret-key** client (the `default` key in
   `SUPABASE_SECRET_KEYS`). That gives it the user id, the workspace scope and the
   allowed ops.
3. For `tools/call`, it checks the op against the token (`opAllowed`),
   then calls `service.rpc('mcp_exec', …)` with the token's user id, the
   op, its arguments, and the workspace scope and per-workspace ops
   (line 1328).
4. `mcp_exec` (`0085_rebrand_orbit.sql:181`) sets `orbit.agent` so
   inserts are stamped as agent-made, switches the role to
   `authenticated` with the token user's `sub` (so RLS applies as in the
   web app), and runs the op. **Today the op bodies are inlined in
   `mcp_exec` itself** (54 branches): migration 0085 redefined it after
   0083 had reduced it to a dispatcher, so the `mcp_<op>` functions from
   0080–0083 are not called.
5. Triggers write events, revisions and counters. Web viewers see the
   change through their own producers' `postgres_changes` bindings.
6. The function returns the JSON-RPC result and fires `captureToolCall`
   to PostHog without waiting for it (line 1342).

### The canonical test today: **fails on other one-row changes**

Renaming a tag today:

- **Passes on the board page.** `boardStream` folds the `tags` row in
  memory (no query, no resync), and chips read the name from the entity
  store, so every chip on an open board updates in one frame.
- **Passes on the workspace stream.** Since #243 the rename travels as
  the workspace relay's targeted `tag-changed` op into the entity store
  and the ws-detail drafts; `workspaceStream` binds tag INSERTs only, so
  the rename re-runs no workspace read and pushes nothing (J6 —
  `e2e/j6-tag-rename.spec.ts` — asserts the zero criterion for real).
- **Other one-row changes are still worse.** Any `team_members` change
  anywhere triggers a `resync` on every open board
  (`src/lib/boards/stream.ts`) and a re-snapshot on every dashboard
  (`boardsStream`); every other `workspaceStream` binding still re-runs
  the full `loadWorkspaceDetail` read per viewer. Those wait on the
  store/consolidation phase (#133/#134).

---

## Part 2 — Target

_Describes: target. This is the locked architecture; parts of it are not
built yet (see Part 3). Read it as "what every change must move toward",
not as a description of today._

### The philosophy (five principles)

1. **Postgres is the truth.** RLS is the only security gate; every surface
   (web, MCP, direct SQL) goes through it. Broadcasts are display hints,
   never trusted.
2. **The network only hides latency.** Writes apply locally first (outbox);
   reads paint from the local store first (stale-while-revalidate). Nothing
   the user opens waits on the network the second time.
3. **One reference per thing.** Every entity exists once — in the database,
   in the client store, in the cache. Views reference it by id; a change to
   the entity updates every view in the same frame. A one-row change that
   forces a re-fetch anywhere is a layering bug (the canonical test below).
4. **Extend, don't replace.** The outbox, the fold, the revision cursor are
   assets. We feed them better payloads; we don't swap the engine.
5. **Measured, or it didn't happen.** Every open path has a perf mark and a
   budget; every layer has counters; deploys are gated by CI.

### The layers

```mermaid
flowchart TB
    subgraph L0["L0 — Database (truth + security)"]
        T["tables + RLS + triggers"]
        EV["events log (one vocabulary)"]
        F["domain functions (single write path)"]
    end
    subgraph L1["L1 — Transport"]
        P["scoped topics → typed row events"]
    end
    subgraph L2["L2 — Store"]
        S["entity store (one reference)"]
        IDB["per-entity cache"]
        Q["selectors"]
    end
    subgraph L3["L3 — Sync"]
        O["outbox: apply → guard → ACK → echo"]
        FO["fold (pure)"]
    end
    subgraph L4["L4 — Domain"]
        SF["server functions (thin)"]
    end
    subgraph L5["L5 — Views"]
        C["components + panels + tokens"]
    end
    L0 --> L4 --> L1 --> L2 --> L5
    L3 --> L2
    C -.->|marks| OBS["observability (PostHog + Workers Logs)"]
    L4 -.-> OBS
```

| Layer | Contract                                             | Owns                                           | May not                  |
| ----- | ---------------------------------------------------- | ---------------------------------------------- | ------------------------ |
| L0    | [`layers/l0-database.md`](./layers/l0-database.md)   | schema, RLS, triggers, events, domain fns      | know the app             |
| L1    | [`layers/l1-transport.md`](./layers/l1-transport.md) | topics, subscriptions, reconnect, event decode | know entity meaning      |
| L2    | [`layers/l2-store.md`](./layers/l2-store.md)         | entity store, cache, selectors, revisions      | fetch, touch DOM         |
| L3    | [`layers/l3-sync.md`](./layers/l3-sync.md)           | outbox, guards, echo, provisional ops, fold    | know UI                  |
| L4    | [`layers/l4-domain.md`](./layers/l4-domain.md)       | server fns, validation, notifications          | know views               |
| L5    | [`layers/l5-views.md`](./layers/l5-views.md)         | components, panels, design tokens              | fetch, hold server state |

### The canonical test

> **A change to one row — rename a tag — must update every surface in the
> same frame, with zero re-fetches and zero `resync`s.**

If a one-row change triggers a snapshot, a poll, or a refetch anywhere,
the layering is broken. This is the acceptance test for the store,
transport and consolidation phases, and the rule every new feature is
reviewed against. The tag-rename journeys pass today (`e2e/j6-tag-rename.spec.ts`,
card #243); Part 1 records which one-row changes still violate it.

### The locked decisions

One line each here. Status, implementation and the full records are in
the [ADR index](../decisions/README.md).

| #   | Decision                                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------- |
| 1   | Client truth = normalized entity store; views derive via selectors                                         |
| 2   | Cache = per-entity IDB keys (not view blobs)                                                               |
| 3   | Delivery = typed row events on scoped topics; `resync` is a fallback                                       |
| 4   | One `events` table (Jira changegroup pattern); `activity` retires                                          |
| 5   | Single write path: web + MCP call the same per-op DB functions                                             |
| 6   | Outbox engine semantics unchanged (Figma write model)                                                      |
| 7   | Counters materialized by triggers, not per-snapshot RPCs                                                   |
| 8   | Observability = PostHog free + Workers Logs + perf counters                                                |
| 9   | Non-goals: CRDTs, bought sync engines, client SQLite, multi-tab single-writer                              |
| 10  | Escape hatch at the connection ceiling: Durable Objects hub (L1-only swap)                                 |
| 11  | Branch model: `main` = prod, `preview` = integration                                                       |
| 12  | Two Supabase projects (free tier); migrations are the only schema path                                     |
| 13  | Preview is private: Cloudflare Access on the preview domain                                                |
| 14  | Deploys are path-based, diffed since the last successful deploy: migrations → functions → worker, in order |
| 15  | CI credentials policy                                                                                      |
| 16  | Frozen design token layer                                                                                  |
| 17  | Typed flag boundary; server-gated developer playground                                                     |

### The canonical feature walkthrough

How to add anything new (a surface, an entity, a mutation) once the target
is in place. Until then, follow it as far as the current code allows, and
don't add to a known violation (each layer doc lists them).

1. **L0**: migration — table + RLS + (if mutable-shared) events trigger.
   If it's a mutation, it becomes a domain function here.
2. **L4**: thin server fn wrapping the domain fn; validation; friendly
   errors; perf mark on the read path.
3. **L1**: the entity rides an existing scoped topic as a typed event —
   new topics require an ADR (connection budget).
4. **L2**: entity lands in the store; selector(s) expose it; cache key
   `type:id` with LRU rank + TTL decided in the same PR.
5. **L3**: if it's a mutation, it's an op: apply/guards/echo registered in
   the op registry; relayed for provisional peers.
6. **L5**: a component reads selectors only. No fetch, no spinner on warm
   open, its own module (not appended to a route).
7. **Measure**: perf mark + budget line; counters for the new path.

---

## Part 3 — Phase status

_Describes: current (the status of each phase), verified against the code
on 2026-12-01._

This is the one roadmap table. "Phase N" rows are the architecture phases
that used to be in this doc. "Perf N" rows are the read-path phases that
used to be in [`performance.md`](./performance.md); code comments still
cite them by those names (for example `src/lib/prefetch.ts`, "Phase 3 of
docs/architecture/performance.md"). The plan itself lives on the Orbit board, and the
Cards column links to it. The board's own phase codes (P0–P9) are numbered
separately: the architecture completion work is under the **P3** epic
**#124**; the **P4** (#142) and **P6** (#165) epics hold later work. Each
phase ships fully working; none requires a big-bang migration.

| Phase   | Goal                                                                                               | Status  | Verified on | Cards                                    |
| ------- | -------------------------------------------------------------------------------------------------- | ------- | ----------- | ---------------------------------------- |
| Phase 0 | CI, observability and this documentation; baseline numbers                                         | done    | 2026-12-01  | —                                        |
| Perf 0  | Profiling: perf marks on every slow open path, the `?perf=1` panel, server slow-read logs          | done    | 2026-12-01  | —                                        |
| Perf 1  | Client cache: IndexedDB + stale-while-revalidate for boards, chats, comments, timelines            | done    | 2026-12-01  | —                                        |
| Perf 2  | Delta sync: 2a trustworthy revision (`0032`); 2b realtime events fold into the producer's snapshot | done    | 2026-12-01  | —                                        |
| Perf 3  | Prefetch by journey: notification-, grant- and dashboard-driven cache warming                      | done    | 2026-12-01  | —                                        |
| Perf 4  | Idle refresh + eviction: LRU/TTL eviction; background refresh; `navigator.storage.persist()`       | partial | 2026-12-01  | —                                        |
| Phase 1 | Entity store + selectors for every entity; board chips and tag page read through it                | partial | 2026-12-01  | #134 (P3 epic #124)                      |
| Phase 2 | Row events: scoped `tags`, join-row events, counters table; a rename is one event, no resync       | partial | 2026-12-01  | #126, #133                               |
| Phase 3 | Events table; live timelines; tag capsule from the log; 10s timeline poll gone                     | done    | 2026-12-01  | —                                        |
| Phase 4 | Channel consolidation: one board + one workspace topic per viewer (sockets → 2 per viewer)         | partial | 2026-12-01  | #133 (realtime RFC), #126 (P3 epic #124) |
| Phase 5 | `mcp_exec` decomposition + single write path: web and MCP call the same per-op functions           | partial | 2026-12-01  | #129–#132 (P3 epic #124)                 |
| Phase 6 | Route decomposition: panels out of routes; no route over ~300 lines; the redesign can start        | partial | 2026-12-01  | #137 (P3 epic #124)                      |

What each status rests on:

- **Phase 0.** CI runs the quality gate (`.github/workflows/quality.yml`);
  perf marks and PostHog are in place (ADR-0008).
- **Perf 0.** Marks: `src/lib/perf.ts`. Panel: `src/components/PerfPanel.tsx`.
  Slow-read warnings: `SLOW_READ_MS` in `src/lib/boards/helpers.ts`.
- **Perf 1.** `src/lib/cache.ts` with `cachedStream`; boards, chats and
  workspace details are cached. The keys are view-shaped; per-entity keys
  belong to Phase 1 (ADR-0002).
- **Perf 2.** `board_revisions` (`0032`); the fold
  (`src/lib/board-fold.ts`) applies events in `boardStream` without
  re-querying.
- **Perf 3.** `src/lib/prefetch.ts`, wired from
  `src/components/NotificationFeed.tsx` (`warmNotificationTarget`, which
  also covers grant notifications) and `src/routes/index.tsx`
  (`warmRecentBoards`).
- **Perf 4 — partial.** LRU + TTL eviction exists (`src/lib/cache.ts`).
  There is no idle background refresh of cached entries, and nothing calls
  `navigator.storage.persist()`.
- **Phase 1 — partial.** The store holds only tags and `card_tags`
  (`src/lib/entity-store.ts:12`). Board chips and the tag pages read tags
  through it; cards, lists, members and boards do not.
- **Phase 2 — partial.** Done on the board topic: workspace-scoped `tags`
  binding, join rows and `card_counters` fold directly
  (`src/lib/boards/stream.ts`). Not done on the workspace stream, which
  re-fetches on a rename (Part 1). Unfiltered `team_members` still causes
  `resync` on boards.
- **Phase 3 — done.** `0075`–`0079`; the board topic binds `events`; the
  card timeline poll is gone (`src/components/board/card-drawer/timeline.ts`).
  The capsule's "< 100ms warm" budget is not measured anywhere.
- **Phase 4 — partial.** Comments and the board chat now ride the board
  topic instead of their own producers. A board viewer still holds 3
  producers + 3 browser channels (Part 1), against a target of 2.
- **Phase 5 — partial.** Per-op functions exist (`0080`–`0084`), but the
  live `mcp_exec` inlines them again (`0085_rebrand_orbit.sql:181`), and no
  web server function calls them.
- **Phase 6 — partial.** Panels exist as modules (`src/components/board/`,
  `src/components/members/`), but these routes are over 300 lines:
  `index.tsx` (738), `profile.tsx` (545), and six more between 300 and 565.
  Card #137 has turned `b/[boardId].tsx` into a 195-line wiring file (helpers
  and panels in `src/components/board/route/`). The boards module and the
  card drawer (#137) are split under L4's module size limit — 1,000
  lines, CI-enforced (`scripts/check-file-sizes.mjs`) since card #137.

The flag foundation and the developer-playground access contract were a
prerequisite for the first redesign surface. Both are done: ADR-0017 and
ADR-0019, `src/lib/flags/` and `src/routes/playground/guard.ts`.
