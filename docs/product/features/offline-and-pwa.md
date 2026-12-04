# Feature: Offline and PWA

**Type:** Feature spec · **Status:** Live (partial; see Known gaps) · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-04 · **Describes:** current · **Cards:** #144, #146, #118
**Purpose:** Installing Orbit as an app, what works without a network today, how changes sync back, and how updates roll out to installed clients.

## What it does (user's words)

"I can install Orbit on my laptop or phone. Boards I've opened before
appear instantly, even on a bad connection, and stay readable offline
with a 'Synced 14:32' stamp. My edits apply immediately and sync when
the connection allows. When a new version ships, Orbit offers to update
without losing what I'm doing."

## Rules & limits

- **Installable:** a web app manifest (`/manifest.webmanifest`, served
  by `vite-manifest-plugin.ts`, linked from `src/Document.tsx`) and a
  service worker (`src/sw.ts`, emitted by `scripts/emit-sw.mjs`).
  `InstallCard.tsx` offers install at an engagement moment, with manual
  steps on iOS, and never promises guaranteed storage.
- **Service worker** (`src/sw.ts`):
  - **Navigations** to app routes (`/`, `/b/`, `/w/`, `/u/`, `/profile`,
    `/search`) are network-first and fall back to the precached app
    shell (`/_shell`) when offline. Other routes fall back to
    `offline.html`. Authed HTML is never cached.
  - **The shell's URL must answer 200 for the worker to install**: its
    precache `addAll` fetches `/_shell`, and one miss discards the
    worker — no offline navigation at all. Cloudflare's asset layer
    serves `_shell.html` at that path by convention; the Node server
    has none, so `src/server/shell.ts` serves the build's document
    there (the gap that left local production builds with no service
    worker until it was closed).
  - **Build assets** (`/assets/*`) are cache-first (immutable).
  - **Images** are stale-while-revalidate (`orbit-images-v1`).
  - It also handles push, notification clicks, and endpoint rotation.
- **Data cache** (`src/lib/cache.ts`): IndexedDB `orbit-cache`, at most
  300 entries, 7-day TTL, LRU, scoped to the user (`cacheSetUser`).
  Keys are view-shaped (`board:<id>`, `ws-detail:<id>`, …) plus
  `tag:<id>`. Every open paints from cache first and revalidates behind
  it. A cache failure degrades to "no cache" and never breaks the app.
- **Prefetch** (`src/lib/prefetch.ts`): at idle time, warms the boards
  you opened recently and the targets of incoming notifications.
- **Writes:** every edit goes through the sync engine's outbox
  (`src/lib/sync.ts`). It applies locally at once, waits for the server
  ACK (10 s timeout), and is retired by the database echo. A 20 s
  durable poll keeps boards converging even if realtime dies silently.
  The board poll is revision-gated: one tiny read, then a full snapshot
  only if the board changed.
- **Persistent card outbox (#144, ADR-0023):** card ops (create,
  update, move, resolve) are also written to IndexedDB
  (`orbit-outbox`, `src/lib/outbox-store.ts`) before dispatch —
  user-scoped, 7-day expiry, 500-op cap. A transport-level send
  failure parks the op (still pending, nothing reverted) instead of
  failing it; one drainer per browser (a Web Lock across tabs)
  re-sends parked ops in queue order when connectivity returns, and a
  reloaded board replays its queue after the first snapshot. Server
  creates are idempotent on `client_op` (a retried create answers with
  the existing card). Other op kinds queue in memory only — the
  follow-up cards extend persistence to them.
- **Connectivity UI:** `ConnectionBanner.tsx` reads the combined
  connectivity signal (`lib/offline-state.ts`, card #147): browser
  events + the realtime socket's state + a `HEAD /api/health` heartbeat
  (3 s timeout) that runs only when the other two disagree or after a
  failed probe. It shows nothing (online), a weak-connection chip
  (degraded — lie-fi caught within ~5 s) or the offline chip. Neither
  blocks editing.
- **Pending-changes UI (#146):** the banner names the work, not just the
  verdict — "Offline — N changes will sync when you reconnect", with N
  the app-wide count of in-flight ops (`lib/sync.ts`'s engine registry,
  the same number the SW update flow reads). The board header carries
  one sync status chip (`SyncStatusChip.tsx`) where the old Syncing
  pill, Offline pill and `SyncWatermark` sat: **Synced HH:MM** (the
  watermark — quiet, nothing pending), **Syncing N…** (N ops in
  flight, reachable or degraded), **Offline · N pending** (offline with
  queued work — parked ops stay visibly pending), and **N failed**
  (a button opening the failures tray, #121). State changes are
  announced to screen readers once per transition (`aria-live="polite"`
  on a hidden region — counts churn per op, kinds are what matters).
  Each item whose op the engine already knows is in flight wears the
  per-item marker (`PendingBadge.tsx`): the card face, a chat message, a
  comment — it resolves when the echo retires. Every chip state renders
  in the playground (`/playground/components/sync-chip`).
- **Unload safety (#146):** a `beforeunload` warning fires only when
  pending ops exist AND the durable outbox is unavailable
  (`lib/unload-guard.ts` reads `outboxIsDurable()` — IndexedDB answered;
  the in-memory fallback dies with the tab). With the durable queue, a
  reload replays card ops on the next boot, so closing the tab offline
  is safe and stays quiet.
- **Updates** (`src/lib/sw-update.ts`): a new worker installs and
  **waits**. It's applied on the next navigation when the outbox is
  empty, or right away if the user clicks "Update now"
  (`SwUpdateChip.tsx`). There's one guarded reload per version per tab.

## Data

Browser only: IndexedDB `orbit-cache`, Cache Storage
(`orbit-shell-<version>`, `orbit-images-v1`), and `localStorage`
conveniences (panel width, chat-seen cache, prompts).

## Web surface

App-wide: the install card, connection banner (with the pending
count), update chip, and the unload warning. On boards: the sync status
chip (the watermark's synced face plus pending/failed states) and the
per-item pending markers on cards, chat messages and comments.
`?perf=1` opens the perf panel (`src/lib/perf.ts`).

## MCP surface

None. Agents are online clients.

## Network & failure behaviour

How it behaves today, against the target network-state contract
(`docs/process/README.md` §7):

| State           | Today                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Online, fast    | Optimistic, no spinner on a warm open                                                                                                                                                                                                                                                                                                                            |
| Online, slow    | Paints from cache, but **navigations wait for the network with no timeout** before falling back to the shell (audit A-43)                                                                                                                                                                                                                                        |
| Lie-fi          | The banner flips to **degraded** within ~5 s (the heartbeat's 3 s probe catches the browser's false "online", #147); navigations still hang (A-43)                                                                                                                                                                                                               |
| Offline         | Cached boards are readable, and edits apply locally and queue. Card ops queue **durably** (#144) — they survive reload, tab close and crash; other ops queue in memory. The banner shows offline **with the queued count** (#146), and the board chip reads "Offline · N pending"                                                                                |
| Reconnecting    | Queued ops send (card ops drain in order, one drainer per browser). A rejected op reverts and shows a failure toast with Retry — the queue never retries a server rejection                                                                                                                                                                                      |
| Session expired | Server fns throw `AuthRequiredError` — for a session the Auth server (or a local proof) positively refused, never for an unanswered ask: offline, timeouts, aborts and 5xx stay transient, so a dead network can never bounce a live visitor to sign-in (#251). Card-op queues survive the sign-in round trip (same user); an explicit sign-out purges the queue |

Offline failures read as offline, everywhere: one classifier
(`src/lib/errors/network.ts`) decides "this failure is the network's"
(the device's combined verdict, a rejected fetch, a failed route-chunk
import, a timeout — never a server answer), and what it says is the
offline page (StatusPage `offline` with Retry) on every surface: a
route load, a panel read, the nav's session reads, and any write
outside the outbox queues. A network failure never surfaces as the
sign-in face, a crash, a generic 500, or the fetch layer's raw text
(the six reported journeys hold it: `e2e/offline.spec.ts`).

## Offline capability matrix (target, ADR-0022)

What each action does offline once #144–#151 ship. It is not how the app
behaves today; see the table above and Known gaps.

| Action                                                        | Offline                                                       |
| ------------------------------------------------------------- | ------------------------------------------------------------- |
| Open a previously opened board                                | Local-only (cached)                                           |
| Edit a card's title, description, priority, tags or assignees | Queued (**shipped**, #144)                                    |
| Create or rename a card, list or board                        | Card: Queued (**shipped**, #144); list/board: Queued (target) |
| Move, resolve or unresolve a card                             | Queued (**shipped**, #144)                                    |
| Comment on a card, post in board chat                         | Queued                                                        |
| Delete a card or list                                         | Queued                                                        |
| Search                                                        | Local-only (warmed data)                                      |
| Card timeline                                                 | Disabled, with the reason                                     |
| Invites, roles, members, teams, access policy                 | Disabled, with the reason                                     |
| Create or revoke an MCP connection                            | Disabled, with the reason                                     |
| Sign in, accept an invite                                     | Online only                                                   |

A new feature adds its actions here with one of these classes.

## Telemetry

`install_choice`, `cache_hit` / `cache_miss` (per entity type),
`mutation_echo`, `sync_resync`, and perf marks as `page_open` /
`panel_open` (`src/lib/telemetry.ts`).

## Known gaps

- **Card ops persist; the rest don't (ADR-0023's slice).** Card ops
  (create, update, move, resolve) survive reload, tab close and crash
  (#144, ADR-0023). List, board, comment, chat and workspace ops still
  queue **in memory only** (audit A-41) — follow-up cards extend the
  durable queue to them. There's no Background Sync. The pending-count
  half of A-42 shipped with #146 (the banner and chip); the
  capability-matrix tooltips (its other half) remain open.
- **Lie-fi:** navigations still hang — no navigation timeout (A-43).
  Connectivity itself no longer trusts `navigator.onLine` alone (#147):
  browser events + the realtime socket + the heartbeat land on
  "degraded" within ~5 s when requests hang.
- **Only some surfaces are cached.** Search results and anything never
  opened aren't. "Offline-friendly reads" holds only for warmed views
  (audit A-16). What IS guaranteed: a network failure surfaces as the
  offline page, never as a crash or a generic 500 — the boundary tiers
  (#118) route it through the shared classifier.
