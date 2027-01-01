# Orbit architecture

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-07  
**Describes:** current + target — [Part 1](#part-1--current-state) is current (how the code works today), [Part 2](#part-2--target) is target (where it is going), and [Part 3](#part-3--phase-status) is the status of getting from one to the other  
**Review trigger:** structural code, schema, or deployment change; a phase changes status; every 6 months  
**Purpose:** The contract every change is reviewed against, and an honest account of how far the code meets it.

This document has three parts, and they must not be mixed:

1. **Current state.** How the system works today, checked against the code
   on 2026-12-07. Every claim cites a path. When a PR changes one of these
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

_Describes: current. Verified against the code on 2026-12-07._

### Where things live today

| Concern               | Where it is today                                                                                                                                                                                                                                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema, RLS, triggers | `supabase/migrations/` (up to `0187`). Events log: `0075`–`0079`. Counters: `0074`. Revisions: `0032`. Realtime v2 topics and broadcast triggers: `0128`–`0139`.                                                                                                                                                                       |
| Web reads and writes  | `'use server'` functions in `src/lib/boards/` and `src/lib/workspaces/` (split by domain, card #137), plus `teams.ts`, `tags.ts`, `notifications.ts`, `profile.ts`. Mutations call the per-op database functions under the caller's JWT; the exceptions are listed in [L4's known violations](./layers/l4-domain.md#known-violations). |
| Realtime              | Realtime v2 (ADR-0030): database triggers broadcast on private board, workspace and personal topics. The browser also holds a presence channel and a workspace relay. All of them share one WebSocket.                                                                                                                                 |
| Client store          | `src/lib/entity-store.ts` holds every entity the views resolve by id: tags, cards, lists, boards, comment counters and the workspace roster (members, teams, memberships, board access). The sync engine still merges page-shaped snapshots (`BoardSnapshot`, `WorkspaceDetail`) and feeds the store from them.                        |
| Write path            | The outbox engine, `src/lib/sync/`, with op registries `src/lib/board-ops.ts` and `src/lib/workspace-ops.ts`. Queued writes persist in IndexedDB (ADR-0023, `src/lib/board-outbox/`).                                                                                                                                                  |
| Cache                 | `src/lib/cache.ts`: IndexedDB, 1,000 entries, 30-day TTL. Entity rows are keyed `type:id` (`src/lib/entity-cache.ts`, `src/lib/chat-cache.ts`); view-shaped keys (`board:`, `board-chat:`, `ws-detail:` and the list pages) are still written beside them.                                                                             |
| MCP                   | `supabase/functions/mcp/index.ts` (Deno edge function; HTTP entry `http.ts`, tool registry `tools.ts` + `tools/` slices, OAuth `oauth.ts`, rate limiting `ratelimit.ts`, telemetry `telemetry.ts`) → `public.mcp_exec`, a dispatcher over per-op functions, last defined in `supabase/migrations/0183_agents_in_conversations.sql`.    |
| Links Worker          | `workers/links/` (a Worker of its own, reached only through a service binding; reads public pages for link previews, ADR-0052).                                                                                                                                                                                                        |
| Views                 | Routes in `src/routes/`, panels in `src/components/`. Every route is under 300 lines, enforced by `scripts/check-file-sizes.mjs` (card #137).                                                                                                                                                                                          |
| Observability         | `src/lib/perf.ts` (marks), `src/lib/telemetry.ts` (PostHog sink), `src/components/PerfPanel.tsx` (`?perf=1`), MCP capture in `supabase/functions/mcp/telemetry.ts`.                                                                                                                                                                    |

### Sequence: a page read (opening a board)

1. The board route (`src/routes/b/[boardId].tsx`) creates the board engine
   (`createBoardEngine`, in `src/components/board/route/create-board-sync.ts`). Its source is
   `cachedStream('board:<id>', …)` (`src/lib/cache.ts`): if IndexedDB holds
   the board, the view paints from it at once.
2. In the browser the engine pulls the rt v2 source
   (`create-board-rt-source.ts`, ADR-0030): the initial snapshot is one
   server fetch (`getBoardSnapshot`, `src/lib/boards/read.ts`: five parallel
   reads, then the dependent reads), then the board topic (joined through
   the rt v2 transport, `src/lib/rt/connection.ts`) delivers the changes,
   decoded into the fold vocabulary and merged by the same engine. The
   drawer's composite slices (timeline, comment pages, chat) consume the
   board topic's v2 hub. The server document render has no transport: it
   reads the same snapshot once (`boardSeed`, `src/lib/boards/seed.ts`)
   and the stream ends.
3. The engine merges the snapshot into its view and writes it to the
   cache. The entity store ingests its rows
   (`entities.ingestBoardSnapshot`) and writes each changed row through
   under its `type:id` key.
4. Components resolve cards, lists, tags and members by id through
   entity-store selectors. A cold open may paint cached entity rows before
   the snapshot lands.
5. In the background, the route folds the workspace topic through the rt v2
   workspace source (the roster and access for the settings drawer,
   `src/components/board/route/create-workspace-sync.ts`), the
   board presence channel and the workspace relay. A 20s revision-gated
   poll (`POLL_MS`, `src/lib/sync/engine.ts`) backs up realtime.

### Sequence: a mutation (the outbox)

1. A user action builds an op from the registry (`src/lib/board-ops.ts`)
   and hands it to the engine (`src/lib/sync/engine.ts`).
2. The engine applies the op to the local view at once and records its
   guards, keyed by entity (`card:<id>`, `list:<id>`, `tag:<id>`; the
   board's own row keeps one sentinel key). Incoming snapshots don't
   overwrite guarded entities while the op is in flight.
3. The route relays the op to other viewers over the board presence
   channel (`presence.broadcastOp`, `src/lib/presence.ts`). Peers apply
   it as a _provisional_ op. They never trust it, and it reverts if no echo
   arrives.
4. The op's `send()` calls a server function, for example `updateCard`
   (`src/lib/boards/cards.ts`). It validates the input and calls the per-op
   database function the MCP tool also calls (`mcp_update_card`), which
   writes the fields, tags, assignees, events and notification rows in one
   transaction (ADR-0005). The call resolving is the ACK.
5. Triggers bump `board_revisions`, write `events` rows and maintain
   `card_counters` in the same transaction.
6. Every open board source receives the trigger's envelope on the board
   topic, folds it into the in-memory snapshot (`src/lib/board-fold.ts`, no
   re-query), and emits the new snapshot. When the author's engine sees
   its change in that snapshot (the echo), it retires the op.
7. On failure or timeout (`ACK_TIMEOUT_MS`, 10s), the op is marked failed,
   the view re-merges without its guard, and a toast names the error
   (`src/components/board/FailureToasts.tsx`).

### Sequence: realtime delivery

The browser reads through the rt v2 transport's shared topics (ADR-0030):
typed row envelopes or id-only notices, broadcast by database triggers
onto private `board:<id>:<v>`, `workspace:<id>:<v>` and `user:<uid>`
topics, authorized by RLS on `realtime.messages`. There is no per-viewer
server producer and no `postgres_changes` binding anywhere in `src/`
(`scripts/check-realtime.mjs` enforces both).

| Channel                  | Where                        | What it carries                                                                              | How it delivers                                                         |
| ------------------------ | ---------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `board:<id>:<v>`         | `src/lib/rt/connection.ts`   | The board's rows (lists, cards, joins, chat, comments, events, revisions) and access notices | Folds into the engine's view (`board-fold.ts`)                          |
| `workspace:<id>:<v>`     | `src/lib/rt/connection.ts`   | Roster, teams, tags, workspace row, board notices                                            | Folds into the entity store and the detail forks                        |
| `user:<uid>`             | `src/lib/rt/connection.ts`   | Inbox, own membership and invite notices, own-profile notice (0139)                          | One targeted read per burst (`notifications-rt.ts`, `rt/user-watch.ts`) |
| Browser: board presence  | `src/lib/presence.ts`        | Presence + broadcast (drag ghosts, op relay)                                                 | Display hints only                                                      |
| Browser: workspace relay | `src/lib/workspace-relay.ts` | Broadcast of workspace ops                                                                   | Provisional ops                                                         |

All channels multiplex on the one `browserClient()` WebSocket, so a
viewer holds exactly one socket (`e2e/rt-v2-one-socket.spec.ts`). The server
render's first values (`boardSeed`, `boardsSeed` in
`src/lib/boards/seed.ts`) are one-shot reads of the existing snapshot
functions; the dashboard's unreachable-chunk fallback serves the same seed.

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
4. `mcp_exec` (`0183_agents_in_conversations.sql`) sets `orbit.agent` so inserts
   are stamped as agent-made, switches the role to `authenticated` with
   the token user's `sub` (so RLS applies as in the web app), and
   dispatches to the op's own `mcp_<op>` function.
5. Triggers write events, revisions and counters, and broadcast the change
   on the realtime topics. Web viewers see it like any other write.
6. The function returns the JSON-RPC result and fires `captureToolCall`
   (`supabase/functions/mcp/http.ts`) to PostHog without waiting for it.

### The canonical test today: **passes for the covered renames**

Three journeys make a one-row change and assert that observers update with
no refetch:

- a tag name (`e2e/j6-tag-rename.spec.ts`);
- a card title (`e2e/canonical-card-rename.spec.ts`);
- a member's display name (`e2e/canonical-member-rename.spec.ts`).

Tag, card and member rows arrive on the realtime topics and fold into the
entity store in place. A full board re-snapshot remains for access changes
(`board_access`), a deleted board, a revision gap the
replay (`changes_since_board`) cannot cover, and a failed card re-read
inside a fold (`src/components/board/route/board-rt-v2-source.ts`). Other
one-row changes are not each covered by a journey.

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
card #243); Part 1 records what is covered and when a re-snapshot still
happens.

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
on 2026-12-07._

This is the one roadmap table. "Phase N" rows are the architecture phases
that used to be in this doc. "Perf N" rows are the read-path phases that
used to be in [`performance.md`](./performance.md); code comments still
cite them by those names (for example `src/lib/prefetch.ts`, "Phase 3 of
docs/architecture/performance.md"). The plan itself lives on the Orbit board, and the
Cards column links to it. The board's own phase codes (P0–P9) are numbered
separately: the architecture completion work is under the **P3** epic
**#124**; the **P4** (#142) and **P6** (#165) epics hold later work. Each
phase ships fully working; none requires a big-bang migration.

| Phase   | Goal                                                                                               | Status  | Verified on | Cards                     |
| ------- | -------------------------------------------------------------------------------------------------- | ------- | ----------- | ------------------------- |
| Phase 0 | CI, observability and this documentation; baseline numbers                                         | done    | 2026-12-07  | —                         |
| Perf 0  | Profiling: perf marks on every slow open path, the `?perf=1` panel, server slow-read logs          | done    | 2026-12-07  | —                         |
| Perf 1  | Client cache: IndexedDB + stale-while-revalidate for boards, chats, comments, timelines            | done    | 2026-12-07  | —                         |
| Perf 2  | Delta sync: 2a trustworthy revision (`0032`); 2b realtime events fold into the producer's snapshot | done    | 2026-12-07  | —                         |
| Perf 3  | Prefetch by journey: notification-, grant- and dashboard-driven cache warming                      | done    | 2026-12-07  | —                         |
| Perf 4  | Idle refresh + eviction: LRU/TTL eviction; background refresh; `navigator.storage.persist()`       | done    | 2026-12-07  | #254, #259                |
| Phase 1 | Entity store + selectors for every entity; board chips and tag page read through it                | partial | 2026-12-07  | #134, #135 (P3 epic #124) |
| Phase 2 | Row events: scoped `tags`, join-row events, counters table; a rename is one event, no resync       | done    | 2026-12-07  | #126, #133, #282–#296     |
| Phase 3 | Events table; live timelines; tag capsule from the log; 10s timeline poll gone                     | done    | 2026-12-07  | —                         |
| Phase 4 | Channel consolidation: one board + one workspace topic per viewer (sockets → 2 per viewer)         | partial | 2026-12-07  | #133, #297 (P3 epic #124) |
| Phase 5 | `mcp_exec` decomposition + single write path: web and MCP call the same per-op functions           | partial | 2026-12-07  | #129–#132 (P3 epic #124)  |
| Phase 6 | Route decomposition: panels out of routes; no route over ~300 lines; the redesign can start        | done    | 2026-12-07  | #137 (P3 epic #124)       |

What each status rests on:

- **Phase 0.** CI runs the quality gate (`.github/workflows/quality.yml`);
  perf marks and PostHog are in place (ADR-0008).
- **Perf 0.** Marks: `src/lib/perf.ts`. Panel: `src/components/PerfPanel.tsx`.
  Slow-read warnings: `SLOW_READ_MS` in `src/lib/boards/helpers.ts`.
- **Perf 1.** `src/lib/cache.ts` with `cachedStream`; boards, chats,
  comments, timelines and workspace details are cached. Per-entity keys
  are Phase 1 (ADR-0002).
- **Perf 2.** `board_revisions` (`0032`); the fold
  (`src/lib/board-fold.ts`) applies v2 envelopes without
  re-querying.
- **Perf 3.** `src/lib/prefetch.ts`, wired from
  `src/components/NotificationFeed.tsx` (`warmNotificationTarget`, which
  also covers grant notifications) and `src/routes/index.tsx`
  (`warmRecentBoards`).
- **Perf 4.** LRU + TTL eviction and `navigator.storage.persist()`
  (`cachePersist`) live in `src/lib/cache.ts`; the idle predownload
  (`src/lib/offline-predownload.ts`) refreshes workspaces and recent boards
  while the app is open.
- **Phase 1 — partial.** Every entity the views resolve is in the store and
  cached per entity (`src/lib/entity-store.ts`). Still open: the engine
  merges page-shaped snapshots, the card drawer's board-wide lookups come
  from snapshot slices, and view-shaped cache keys remain
  ([L2](./layers/l2-store.md#known-violations),
  [L3](./layers/l3-sync.md#known-violations)).
- **Phase 2.** A one-row change reaches the client as a typed row event or
  an id-only notice, and `resync` is left for access changes and the drift
  bound (ADR-0003, ADR-0030; the v1 producers are gone, #296).
- **Phase 3 — done.** `0075`–`0079`; `events` rows ride the board topic;
  the card timeline poll is gone (`src/components/board/card-drawer/timeline.ts`).
  The capsule's "< 100ms warm" budget is not measured anywhere.
- **Phase 4 — partial.** One WebSocket per viewer, but more than two
  topics: a board viewer holds the board, workspace and personal topics
  plus presence and the relay
  ([L1](./layers/l1-transport.md#known-violations)).
- **Phase 5 — partial.** Web and MCP call the same per-op functions and
  `mcp_exec` only dispatches. `createWorkspace` and `inviteMember` still
  write tables from TypeScript ([L4](./layers/l4-domain.md#known-violations)).
- **Phase 6.** No route is over 300 lines and no module over 1,000;
  `scripts/check-file-sizes.mjs` enforces it with an empty allow-list
  (card #137).

The flag foundation and the developer-playground access contract were a
prerequisite for the first redesign surface. Both are done: ADR-0017 and
ADR-0019, `src/lib/flags/` and `src/routes/playground/guard.ts`.
