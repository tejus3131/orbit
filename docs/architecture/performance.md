# Performance architecture

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-23  
**Last verified:** 2026-12-01  
**Describes:** evidence (the diagnosis, dated 2026-11-23) + target (the four layers and the budgets); status lives in `docs/architecture/overview.md`  
**Review trigger:** a performance phase lands or the budget model changes  
**Purpose:** Why the app was slow and the architecture that fixes it.

Why Orbit felt slow (the diagnosis below records the state when this doc
was written, before the cache and fold landed) and what we're building to
fix it. Companion doc: [`performance-rules.md`](../standards/performance-rules.md) —
the checklist every change must pass so we never drift back into the bad state.

Origin: board card **#45 — "application is slow, needs to be profiled and
optimised."**

## The diagnosis (as of 2026-11-23)

Orbit already has the hard half of a fast architecture. The **write path**
(`src/lib/sync/engine.ts`) is the same outbox design Linear uses: a user action
applies to the local view instantly, the server call's resolution is the ACK,
live-stream echoes retire the op, failures surface with the exact error. No
spinner on any mutation, edits feel instant, other viewers see provisional
predictions within milliseconds.

The **read path** undoes it. Every _opening_ in the app is a cold fetch:

- **Card timeline** — `getCardEvents` runs on every Settings-tab open
  (a server-function round trip: Worker → Supabase over HTTPS → back), then
  polls every 10 s. This is the "3+ seconds to open a card's timeline" on the
  card.
- **Board chat / card comments** — each panel open spins up a fresh
  `live()` producer: auth check → realtime channel subscribe → initial
  snapshot fetch. The subscribe alone costs hundreds of milliseconds before
  the first byte of data.
- **Board open** — `boardStream` runs `snapshot()`: six parallel Supabase
  queries (board, lists, cards + tags, activity head, access, stats) and
  re-runs them **for every connected viewer** on **every** change on the
  board (coalesced, but still a full re-snapshot, not a delta).
- **Notifications warm nothing.** A notification arrives pointing at card
  #45 — clicking it starts every fetch from zero.

There is **no client-side cache at all**. `localStorage` holds trivia (panel
width, seen stamps). Nothing about the data survives a navigation, a reload,
or a second open. The network is in the critical path of every open, and the
network is the slowest thing we own.

## The target (validated, not invented)

The same design keeps showing up in every fast collaboration product:

- **Linear** — the UI's database is IndexedDB in the browser. Queries go to a
  local store; the server is a sync target, not a source of truth. Writes
  mutate locally and sync in the background; the server pushes small deltas
  and each delta re-renders one cell.
- **Notion** — added a client-side SQLite cache (WASM, SharedWorker + OPFS)
  in front of the existing API. Page navigation got ~20% faster overall and
  28–33% faster for users far from their servers. They did _not_ rewrite the
  app — they added the cache layer.
- **Slack / Superhuman** — persistent push connection plus local stores; the
  client almost never fetches on open.

Orbit's plan is the same shape, built **around the sync engine we already
have** rather than adopting an off-the-shelf sync engine (Zero, PowerSync,
ElectricSQL, Triplit). Buying one would mean throwing away the custom write
path (outbox, guards, `client_op` temp ids) that already works, and bending
SolidStart to their client model. Extend, don't replace.

### The four layers

1. **Client cache (the 80% win).** Every read path gets an IndexedDB-backed
   cache: board snapshots, board chats, card comments, card timelines,
   workspace rosters. On open: paint from cache **instantly**, then
   revalidate in the background (stale-while-revalidate). A second open of
   anything costs ~0 ms. First open still fetches cold — the cache only
   helps after the data has been seen once, which is exactly the "3-second
   timeline" case: every open after the first is instant. Assets get the
   same posture: the service worker keeps a TTL/LRU-bounded
   stale-while-revalidate image cache (board card #51), so an avatar
   rendered in a dozen places loads once and a re-upload's new URL
   invalidates the old entry.
2. **Delta sync.** Live producers stop re-sending full snapshots. A client
   that holds revision N asks for "rows since N," and change notifications
   ship the changed rows, not a re-fetch of the world. This fixes both
   user-perceived latency (echoes land sooner) and server cost (which
   scales per-viewer today).

   **The revision is trustworthy now** (Perf 2a, migration `0032`):
   `board_revisions` is bumped by a database trigger, in the same
   transaction as every board-scoped change — deletions included, and
   regardless of which path wrote (server functions, MCP, direct SQL).
   The revision no longer depends on the app-side `activity` log, which
   was later retired in favour of the `events` table
   (`supabase/migrations/0078_retire_card_events_activity.sql`, ADR-4). Perf 2b folds realtime change
   events into a per-connection in-memory snapshot — no database work on
   the hot path — keeping the wire shape (and the sync engine's echo,
   guard and revert semantics) untouched. Wire-level delta payloads can
   follow later if profiling shows the wire matters; the expensive part
   (six queries × viewers × changes) is gone.

3. **Prefetch by journey.** Warm the cache where the user is _about_ to go:
   a notification arrives → its card, board and chats stream into the cache
   on `requestIdleCallback`; a board-grant arrives → the board snapshot
   loads in the background; the dashboard → the most recently used boards;
   the pointer (#139) → a hovered board tile warms its snapshot, a hovered
   card warms the two streams its drawer opens. Prefetch is always
   idle-time, always cancellable, never blocking.
4. **Bounded stores.** The cache is not "cache everything forever." It keeps
   what's open, what notifications point at, and the most recently used
   boards; everything else ages out (LRU + per-entity TTL). Heavy streams
   cache only their latest page (chats: 100, comments: 30 — extend on
   demand), the same "data-level code splitting" Linear uses for its heavy
   tables. `navigator.storage.persist()` is requested so the browser doesn't
   evict us under pressure.

The write path stays exactly as it is. The sync engine already gives
optimistic mutations; the cache completes the picture on the read side.

## Phases

The read-path phases (profiling, cache, delta sync, prefetch, idle
refresh) used to have their own table here, with numbering that clashed
with the architecture phases. They are now the **Perf 0–4** rows of the
single phase table in
[`overview.md` → Part 3 — Phase status](./overview.md#part-3--phase-status),
which records each phase's status, verification date and board cards.
Code comments that cite "Phase N of docs/architecture/performance.md" refer to those
Perf rows. This doc keeps the diagnosis, the rationale and the budgets.

## Budgets

"Fast" needs numbers, and the perf marks (Perf 0) measure them. Targets:

| Path                                              | Budget                                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Warm open of any cached view (paint from cache)   | ≤ 100 ms                                                                              |
| Warm open to interactive (composer usable)        | ≤ 200 ms                                                                              |
| Cold open of a panel (first visit, cache empty)   | ≤ 1.5 s p95                                                                           |
| Notification click → card open (prefetched, #139) | ≤ 200 ms                                                                              |
| Local mutation → visible to another viewer (echo) | ≤ 500 ms p95                                                                          |
| Delta apply (revalidate) on an open view          | ≤ 300 ms p95 (≥ 7 nights; per-night breaches are reported, [#314](#perf-marks-in-ci)) |

The long-column criterion (card #139 — "a column with 1,000 cards scrolls
at 60 fps on mid Android") is measured, CPU-throttled, by
[`scripts/trace-column.mjs`](../../scripts/trace-column.mjs); its
committed summary lives at
[`perf-traces/column-trace-1000.emulated.json`](./perf-traces/column-trace-1000.emulated.json)
— explicitly EMULATION (4× CDP throttle on desktop Chromium); the real
mid-range Android trace is the maintainer's.

Cold opens are bounded by physics (browser → Worker → Supabase and back);
the budget above is honest about that. Everything the user does a second
time must be instant — that is the rule, and the cache is how we keep it.

### Perf marks in CI

The budgets above are enforced, not aspirational. The marks only exist
in a browser, so the gate rides the perf journey's nightly artifact
(W6 in [`runbooks/ci-cd.md`](../runbooks/ci-cd.md)): after J10 runs,
`pnpm check:perf`
([`scripts/check-perf-budgets.mjs`](../../scripts/check-perf-budgets.mjs), #159)
judges each open label's p95 (warm and cold separately) and each
revalidate label's p95 against these rows — warm open ≤ 100 ms,
cold open ≤ 1.5 s, revalidate ≤ 300 ms — and fails the nightly run on a
regression. The journey itself asserts instrumentation only (a
wall-clock bound there would flake); the budget step is the tripwire.
Ceilings only ever shrink, like the JS table below.

**Wire-bound marks are reported, not failed (#314).** The cold-open and
revalidate ceilings were calibrated where the worker↔Supabase wire is
~0 ms and labels carry many samples; the nightly has neither. It
records n = 1–2 samples per label on a wire the environment swings
2–5× between runs (preview dispatches of 2026-12-05, same code minutes
apart: every server function uniformly ~2× slower, runner colo PDX →
IAD, warm opens unchanged at 2–12 ms; `cf-placement: local-*` every
night — Supabase fronts `*.supabase.co` with its own edge, so Smart
Placement's analysis sees fast fetches and keeps the worker
request-local, voiding ADR-0027's premise for these fetches). A code
regression inflates specific paths; the environment inflates everything
at once — a per-night absolute ceiling cannot tell the two apart at
n = 1, and this doc already assigns the absolute verdict for preview to
the p95 over ≥ 7 nights (the maintainer-filled column of
[`target.md`](./target.md)). So `check:perf` splits the classes:

- **Enforced — a breach fails the run:** warm opens (the cache
  contract) and the notification journey (prefetched). Their marks are
  wire-free, stable at 2–17 ms across every run; a breach is the app's,
  always.
- **Reported — a breach prints a `::warning::` annotation and a `warn`
  row, and the run stays green:** cold opens and revalidates. Their
  absolute numbers accumulate into the ≥ 7-night p95 column, where the
  documented verdict happens; a sustained regression is the same
  warning every night, impossible to miss in the table.

The report also prints the night's wire allowance —
`1.25 × the MEDIAN cold open` — as context beside each revalidate row
(`base 300 + wire`): what the same night's query path demonstrably
delivered, so a reported breach can be read against the wire it rode.
The median anchors it, not the max: one spiked sample (run 6's
dashboard-open 2159 ms) must not inflate the allowance the way the
max-anchored first cut let it (2699 ms).

First load also carries a lab gate: `pnpm check:lighthouse`
([`scripts/check-lighthouse.mjs`](../../scripts/check-lighthouse.mjs), #159)
runs in the quality `client` job on every UI PR — the built Worker
served by `wrangler dev --local` with placeholder vars (the public pages
make no Supabase call), lighthouse driving the pinned Playwright
Chromium across `/`, `/sign-in`, `/contact`, `/docs/mcp` and
`/legal/privacy`. Ceilings (LCP ≤ 2.4 s, CLS ≤ 0.05, TBT ≤ 200 ms — TBT
is INP's lab proxy) were set from the first measured run (#159: LCP
912–920 ms, CLS 0.000, TBT ≤ 8 ms) and sit at the Core Web Vitals
"good" boundaries with runner headroom, not at the baseline. The same
check also judges the four Lighthouse CATEGORY scores (performance,
accessibility, best-practices, SEO) — each must score ≥ 0.9, the
"good" band's floor (#159's second pass: the measured pages score
0.96–1.00). Lab numbers are orientation, not truth — the field-side
signal is the app's own marks above and the telemetry sink.

### First-load JS (per route, gzip)

First load is the one thing the cache can't help (perf rule 9), so each
measured route carries a ceiling, enforced by `pnpm check:bundle`
([`scripts/check-bundle.mjs`](../../scripts/check-bundle.mjs), quality
`client` job): the entry chunk's static import closure plus the route
chunk's — dynamic imports and the chunks they pull are deliberately NOT
initial JS. Ceilings only ever shrink; landing a split means landing the
smaller number in the same PR. #138 set the first ceilings (from the
322/386/318/316 KiB baseline: posthog-js moved to an idle dynamic import,
the card drawer / chat / settings panels became lazy chunks, and
marked + DOMPurify now ride the first markdown render):

| Route                         | Ceiling (gzip KiB) |
| ----------------------------- | ------------------ |
| `/`                           | 210                |
| `/b/:boardId`                 | 224                |
| `/w/:workspaceId/tags/:tagId` | 205                |
| `/docs/mcp`                   | 204                |

`/b/:boardId` has been raised twice since #138 set it: → 222 (#134
slice 3 — the L2 store now normalizes the workspace roster the board
route's own sync ingests) and → 224 (#135 — the entity cache's
hydration join plus the drawer/dashboard store reads landed together
at 222.0, exactly on the line; both are load-bearing first-paint
reads). The reasoned history lives in `scripts/check-bundle.mjs`,
where the number lives.
