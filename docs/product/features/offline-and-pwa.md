# Feature: Offline and PWA

**Type:** Feature spec · **Status:** Live (partial; see Known gaps) · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-01 · **Describes:** current · **Cards:** #144, #118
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
- **Connectivity UI:** `ConnectionBanner.tsx` reads the combined
  connectivity signal (`lib/offline-state.ts`, card #147): browser
  events + the realtime socket's state + a `HEAD /api/health` heartbeat
  (3 s timeout) that runs only when the other two disagree or after a
  failed probe. It shows nothing (online), a weak-connection chip
  (degraded — lie-fi caught within ~5 s) or the offline chip.
  `SyncWatermark.tsx` stays the per-board "Synced HH:MM" stamp from
  the last merged revision. Neither blocks editing.
- **Updates** (`src/lib/sw-update.ts`): a new worker installs and
  **waits**. It's applied on the next navigation when the outbox is
  empty, or right away if the user clicks "Update now"
  (`SwUpdateChip.tsx`). There's one guarded reload per version per tab.

## Data

Browser only: IndexedDB `orbit-cache`, Cache Storage
(`orbit-shell-<version>`, `orbit-images-v1`), and `localStorage`
conveniences (panel width, chat-seen cache, prompts).

## Web surface

App-wide: the install card, connection banner, update chip, and the
sync watermark on boards. `?perf=1` opens the perf panel
(`src/lib/perf.ts`).

## MCP surface

None. Agents are online clients.

## Network & failure behaviour

How it behaves today, against the target network-state contract
(`docs/process/README.md` §7):

| State           | Today                                                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Online, fast    | Optimistic, no spinner on a warm open                                                                                                              |
| Online, slow    | Paints from cache, but **navigations wait for the network with no timeout** before falling back to the shell (audit A-43)                          |
| Lie-fi          | The banner flips to **degraded** within ~5 s (the heartbeat's 3 s probe catches the browser's false "online", #147); navigations still hang (A-43) |
| Offline         | Cached boards are readable, and edits apply locally and queue **in memory**. The banner shows offline                                              |
| Reconnecting    | Queued ops send. A rejected op reverts and shows a failure toast with Retry                                                                        |
| Session expired | Server fns throw `AuthRequiredError`. Queued edits aren't preserved across the sign-in round trip                                                  |

## Offline capability matrix (target, ADR-0022)

What each action does offline once #144–#151 ship. It is not how the app
behaves today; see the table above and Known gaps.

| Action                                                        | Offline                   |
| ------------------------------------------------------------- | ------------------------- |
| Open a previously opened board                                | Local-only (cached)       |
| Edit a card's title, description, priority, tags or assignees | Queued                    |
| Create or rename a card, list or board                        | Queued                    |
| Move, resolve or unresolve a card                             | Queued                    |
| Comment on a card, post in board chat                         | Queued                    |
| Delete a card or list                                         | Queued                    |
| Search                                                        | Local-only (warmed data)  |
| Card timeline                                                 | Disabled, with the reason |
| Invites, roles, members, teams, access policy                 | Disabled, with the reason |
| Create or revoke an MCP connection                            | Disabled, with the reason |
| Sign in, accept an invite                                     | Online only               |

A new feature adds its actions here with one of these classes.

## Telemetry

`install_choice`, `cache_hit` / `cache_miss` (per entity type),
`mutation_echo`, `sync_resync`, and perf marks as `page_open` /
`panel_open` (`src/lib/telemetry.ts`).

## Known gaps

- **The outbox isn't persistent (#144).** Offline edits are lost on
  reload or tab close (audit A-41). There's no backoff or Background
  Sync, and no "N changes pending" count (A-42). Don't claim offline
  editing is safe until #144 ships.
- **Lie-fi:** navigations still hang — no navigation timeout (A-43).
  Connectivity itself no longer trusts `navigator.onLine` alone (#147):
  browser events + the realtime socket + the heartbeat land on
  "degraded" within ~5 s when requests hang.
- **Only some surfaces are cached.** Search results and anything never
  opened aren't. "Offline-friendly reads" holds only for warmed views
  (audit A-16).
- No per-panel error boundaries (#118), so one failed read can blank a
  route even offline.
