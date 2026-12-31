# Feature: Offline and PWA

**Type:** Feature spec · **Status:** Live (partial; see Known gaps) · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-05 · **Describes:** current · **Cards:** #144, #146, #148, #118, #254, #255, #258, #259, #267
**Purpose:** Installing Orbit as an app, what works without a network today, how changes sync back, and how updates roll out to installed clients.

## What it does (user's words)

"I can install Orbit on my laptop or phone. Boards I've opened before
appear instantly, even on a bad connection, and stay readable offline
with a 'Synced 14:32' stamp. My edits apply immediately and sync when
the connection allows. If the network drops entirely, a reload still
shows me my boards — I stay signed in on my own device — and I can read
but not change anything until I'm back. Signing out works even with no
network. When a new version ships, Orbit offers to update without
losing what I'm doing."

## Rules & limits

- **Offline is read only (ADR-0026):** with no connection, nothing new
  can be started — no add, edit, move, resolve, delete, comment, chat,
  or board create/delete. The board drops its editing controls and
  drag, the header reads "Offline · read only", composers are replaced
  by a note saying why, and an action from a dialog that was already
  open is refused with a toast (`refusedOffline`). A comment, chat
  message or description typed before the drop is there on reconnect
  (a half-typed quick-add card or list name is not), and editing
  returns without a reload.
  A weak connection keeps editing on. A change already being sent when
  the connection drops is kept in the queue below and sent later.
- **Installable:** a web app manifest (`/manifest.webmanifest`, served
  by `vite-manifest-plugin.ts`, linked from `src/Document.tsx`) and a
  service worker (`src/sw.ts`, emitted by `scripts/emit-sw.mjs`).
  `InstallCard.tsx` offers install at an engagement moment, with manual
  steps on iOS, and never promises guaranteed storage.
- **Service worker** (`src/sw.ts`):
  - **Registration** happens on every app load, signed in or not
    (#254 — `ensureServiceWorker`, `src/lib/sw-update.ts`): a
    never-signed-in device must already have the worker when the
    network drops, or its offline reloads can never be served.
    `PushSetup.tsx` (session-gated) remains the push-facing registrar.
  - **Navigations** to app routes (`/`, `/home`, `/b/`, `/w/`, `/t/`, `/p/`,
    `/search`) are network-first and fall back to the precached app
    shell (`/_shell`) when offline. **A hanging network gets the shell
    too (#148):** an app-route navigation whose network response has
    not started within 3 s is answered with the shell, exactly as an
    offline navigation, and a response that arrives in time is used as
    is — server answers (404, 500, redirects) keep their own behaviour.
    The budget rides ONLY app routes: every network-only path
    (`/auth`, `/auth` — magic-link confirm and OAuth callbacks —
    `/invite`, `/api/`, `/mcp`, `/docs`, `/playground`,
    `/legal`, `/contact`, `/.well-known`) and any other non-app route
    never gets the timeout, because there a late server answer is still
    the truth and the shell would mask the real result of a ceremony in
    flight. Other routes fall back to `offline.html` only when the
    network actually fails. Authed HTML is never cached. The shell
    itself is **session-neutral** (#254): the build renders it with
    every session-dependent read parked (`x-orb-offline-shell` +
    `shellRenderHold`, `src/lib/offline-query.ts`), so the precached
    document holds the app chrome with loading placeholders and no
    identity, workspace or flag values — the client hydrates it and the
    wrapped reads answer from the saved copies. The build fails if a
    session read leaks into the document.
  - **The shell's URL must answer 200 for the worker to install**: its
    precache `addAll` fetches `/_shell`, and one miss discards the
    worker — no offline navigation at all. Cloudflare's asset layer
    serves `_shell.html` at that path by convention; the Node server
    has none, so `src/server/shell.ts` serves the build's document
    there (the gap that left local production builds with no service
    worker until it was closed).
  - **Build assets** (`/assets/*`) are cache-first (immutable), and so is
    the app font (`/fonts/*`, replaced with each deploy's new cache).
  - **Images** are stale-while-revalidate (`orbit-images-v1`).
  - It also handles push, notification clicks, and endpoint rotation.
- **Data cache** (`src/lib/cache.ts`): IndexedDB `orbit-cache`, at most
  1000 entries, 30-day TTL, LRU, scoped to the user (`cacheSetUser`).
  Keys are view-shaped (`board:<id>`, `ws-detail:<id>`, …) plus
  `tag:<id>`. Every open paints from cache first and revalidates behind
  it. A cache failure degrades to "no cache" and never breaks the app.
- **Persisted identity + saved reads (#254):** the last-known profile
  and a saved copy of every core read (`me`, `workspaces`,
  `workspace-detail`, `my-tokens`, `connection`, `flags`) live in
  IndexedDB `orbit-offline` (`src/lib/offline-identity.ts`). The
  read-through wrapper (`offlineQuery`, `src/lib/offline-query.ts`) is
  **network-first**: a transport failure serves the saved copy, while
  any real server answer — including a positive "no session" — wins and
  updates (or clears) the copy. A request still unanswered after the
  same 3 s lie-fi budget (#148) serves the saved copy too, so a
  hanging network paints saved data instead of the loading shell; with
  nothing saved the read keeps waiting on the network exactly as
  before. The request is not abandoned: a later server answer is saved
  and, when it differs, the screen re-reads and shows it. Because a normal page load answers from the server render,
  the wrapper persists the hydrated answer too (the saved copy exists
  from the very first online visit, not just after a refresh). Saved
  copies are namespaced by the identity's id, so a different account on
  the same device sees none of the previous user's data, and the
  identity seeds the data cache's user scope at boot (before the first
  cache read computes its key). A device with nothing saved keeps the
  old behaviour: the offline page, never a sign-in invitation.
- **Offline sign-out (#254):** the sign-out call can never reach the
  server offline, so the menu's and profile's sign-out paths sign the
  **device** out locally at once — identity, saved copies, cache and
  queued edits all go (`signOutLocally`), and the sign-out
  question says how many queued edits would be lost ("N changes not
  sent yet will be lost."). The browser's auth cookies go too, so a reload renders
  signed out; they are kept aside in `localStorage` because the server
  needs them to revoke the session. A pending flag
  (`orbit-pending-signout`, holding the scope) makes the next online
  moment call `endServerSession` with the kept cookies
  (`flushPendingSignOut`), and both are removed only once Auth has
  answered. While the flag is set no wrapped read touches the network —
  each answers with its signed-out stand-in. The online sign-out path
  is unchanged.
- **One shell for every route (#254):** the precached document carries
  no route content and is marked `data-orb-shell`; the client renders
  the requested route after hydrating it (`isShellDocument`).
- **Reconnect (#254):** a live source that failed while offline is
  pulled again when connectivity returns (`src/lib/sync/engine.ts`); #260
  extends the re-pull to a source that never delivered anything (a
  surface opened offline with nothing saved), so its "needs a
  connection" state fills without a reload.
- **Offline history honesty (#260):** a card's comments, the board chat
  and the card's activity are saved on view by the same `cachedStream`
  wrap every surface uses, so viewed history paints again offline —
  including after a full reload. Offline with nothing saved, each says
  "… needs a connection — isn't saved on this device yet" instead of an
  untrue "no comments / no messages / no history", the composer gives
  way to the read-only note, and the controls that need the server
  ("Load earlier", editing or deleting an existing comment or message)
  are hidden with the shared reason.
- **Reopened board, offline (#262):** a card's drawer restores only that
  card's queued comments, and another card is a fresh drawer. After
  reconnect a landed create is one row (matched by its create stamp),
  even while a comment or edit is still queued behind it.
- **Unsaved boards, offline (#255):** clicking a link to a board with
  no saved snapshot stays on the page and says so
  (`src/lib/offline-board-guard.ts`); reaching one by URL shows the
  board route's offline page.
- **Prefetch** (`src/lib/prefetch.ts`): at idle time, warms the boards
  you opened recently and the targets of incoming notifications.
- **Predownload (#259):** while online and signed in, the app quietly
  saves ahead of time what offline use needs — every workspace's
  screens bundle (`ws-detail:<id>`, the members/teams/tags/settings
  seed), the boards list, the inbox, the 20 most recently updated
  boards, and the profile page's own reads — the connections list and
  the status — through their offline wrappers (#261)
  (`src/lib/offline-predownload.ts`, mounted session-gated as
  `OfflinePredownload`). It writes the exact keys and shapes the open
  paths read, so a pre-downloaded screen opens through the existing
  code — no second path. The budget: it starts at idle after load,
  fetches one request at a time, stops when the connectivity verdict
  goes offline, waits while the tab is hidden, skips entirely when
  `navigator.connection.saveData` is set, and runs at most every 6
  hours per user (a throttle marker in the user-scoped cache, cleared
  by sign-out with the data it throttles). Only a run that finished is
  recorded, so one cut short starts again on the next load. The bell reads
  the saved inbox through the same `cachedStream` wrap every surface
  uses, so offline it opens on the saved list; a user change mid-run
  stops it before its next write, and sign-out clears it with the
  cache.
- **Writes:** every edit goes through the sync engine's outbox
  (`src/lib/sync/engine.ts`). It applies locally at once, waits for the server
  ACK (10 s timeout), and is retired by the database echo. A 20 s
  durable poll keeps boards converging even if realtime dies silently.
  The board poll is revision-gated: one tiny read, then a full snapshot
  only if the board changed.
- **Persistent outbox (#144, #256, ADR-0023):** queueable writes (card,
  comment, list and board edits, board chat posts, and board create and
  delete) are also written to IndexedDB (`orbit-outbox`,
  `src/lib/outbox-store.ts`) before dispatch — user-scoped, 7-day expiry,
  500-op cap. A transport-level send failure parks the op (still pending,
  nothing reverted) instead of failing it; one drainer per browser (a Web
  Lock across tabs) re-sends parked ops in queue order when connectivity
  returns, and a reloaded board replays its queue after the first
  snapshot. Server creates are idempotent on `client_op` (a retried create
  answers with the row it already made, ADR-0025), so a lost reply or a 5xx
  re-sends them without duplicates. Access, role, invite, member, team and
  connection ops are never queued (ADR-0022). The kinds are listed in
  `src/lib/outbox-authors.ts`.
- **Connectivity UI:** `ConnectionBanner.tsx` reads the combined
  connectivity signal (`lib/offline-state.ts`, card #147): browser
  events + the realtime socket's state + a `HEAD /api/health` heartbeat
  (3 s timeout) that runs only when the other two disagree or after a
  failed probe. It shows nothing (online), a weak-connection chip
  (degraded — lie-fi caught within ~5 s) or the offline chip. Only the
  offline state makes the app read only.
- **Offline screens (#255):** offline, nothing looks broken, and what
  can't be done says so BEFORE the user starts. One reactive primitive
  (`useOffline` in `src/lib/use-offline.ts` — the combined verdict's
  hard `offline` state; lie-fi is NOT it) and one visible reason
  (`OfflineNote.tsx`, "Offline — needs a connection", `role="status"`)
  gate every server-bound control on the members, board-settings,
  profile, connection, team and tag surfaces: disabled, with the why
  beside it — never tooltip-only, never a click that fails after.
  Board, card, list, comment and chat writing are unavailable too
  (ADR-0026). An uncached board open offline is gated
  (`src/routes/b/[boardId].tsx`): the gate swaps in within a frame of
  its cache read — before the engine's empty seed can paint a
  nameless board — and shows the offline status page with the
  board-specific why and a way back, plus a quiet toast
  (`OfflineToast.tsx`) on a client-side hop; it lifts on its own when
  the connection returns. Connection details are never cached, so
  their page gates on the verdict itself offline and re-runs its load
  the moment the connection returns. Search states its condition
  ("Search needs a connection") instead of erroring, and a pending
  query fires on reconnect. Panels with saved data keep rendering it —
  offline never replaces a working panel with an error.
- **Pending-changes UI (#146):** the banner names the work, not just the
  verdict — "Offline — read only · N changes will send when you
  reconnect" ("read only until you reconnect" with none), with N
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
  **waits**. The tab applies it by itself on the next navigation, or once
  it has been hidden for 10 seconds, as long as no edit is in flight and no
  form, dialog or editor is in use. "Update now" (`SwUpdateChip.tsx`) skips
  the wait. Other open tabs reload at their own next safe moment, and keep
  working until then: the worker keeps the chunks of the last two builds. A
  page that fails to load, or misses a chunk the server no longer has, takes
  the update at once. There's one guarded reload per version per tab.
- **Saving from an older tab** (ADR-0041): works. A server function that no
  longer exists answers "Orbit was updated. Reload the page, then try again."
  and nothing is saved.

## Data

Browser only: IndexedDB `orbit-cache`, `orbit-outbox`, and `orbit-offline`
(the last-known identity + the saved read copies, #254), Cache Storage
(`orbit-shell-<version>`, `orbit-images-v1`), and `localStorage`
conveniences (panel width, chat-seen cache, prompts, and the
`orbit-pending-signout` flag, #254). The predownload's throttle marker
(#259) is not one of those: it rides the user-scoped cache so sign-out
clears it with the data it throttles.

## Web surface

App-wide: the install card, connection banner (with the pending
count, and the offline entry to the queue panel), the queue panel
(#258) with its online failed/conflict chip, update chip, the offline
toast, and the unload warning. On
boards: the sync status chip (the watermark's synced face plus
pending/failed states) and the per-item pending markers on cards, chat
messages and comments. Offline (#255): the `OfflineNote` reason beside
every disabled server-bound control, and the board gate's status page
on an uncached open. `?perf=1` opens the perf panel
(`src/lib/perf.ts`).

## MCP surface

None. Agents are online clients.

## Network & failure behaviour

How it behaves today, against the target network-state contract
(`docs/process/README.md` §7):

| State           | Today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Online, fast    | Optimistic, no spinner on a warm open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Online, slow    | Paints from cache; app-route navigations and wrapped reads wait at most the 3 s lie-fi budget (#148) before answering from the shell/saved copies — a later server answer is saved and shown when it differs. Network-only surfaces (sign-in, `/auth/confirm`, OAuth/connect, invites) carry no budget: a slow network still gets the server's real answer, never a fallback that masks it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Lie-fi          | The banner flips to **degraded** within ~5 s (the heartbeat's 3 s probe catches the browser's false "online", #147); app-route navigations answer with the precached shell within 3 s (#148), and the saved data paints from the wrapped reads' own budget — no hang (A-43 closed)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Offline         | Read only (ADR-0026): cached boards are readable and nothing new can be started; each place says why. A change already being sent when the connection dropped stays in the durable queue (#144, #256) and survives reload, tab close and crash; the banner counts it and opens the queue panel. A reload paints **signed-in saved data** (#254): the identity, workspace, token and flag reads answer from the saved copies and the boards list from the cache — only a device with nothing saved gets the offline page, never a sign-in face. Signing out works offline too (device-local at once, server half pending, #254). Controls that hit the server directly (access, invites, account, connections, teams, tags, search) disable with a visible reason before the click (#255); opening a board never saved on this device keeps you where you are and says why |
| Reconnecting    | Queued ops send in enqueue order, per entity, one drainer per browser under a Web Lock (#256). The **app-wide drainer** (mounted at the app root) wakes on app start and every reconnect from **any** screen — the board does not need to be open. A rate limit — or a 5xx on a write the server dedupes — leaves the record waiting and re-sends with backoff. A server refusal keeps the record in the queue as `failed`/`conflict` with a plain reason (retry or cancel there) — never silently dropped, never retried forever; dependents are held. A pending offline sign-out ends the server session first (#254), then every read revalidates itself in place — no signed-out flash, no manual reload                                                                                                                                                              |
| Session expired | Server fns throw `AuthRequiredError` — for a session the Auth server (or a local proof) positively refused, never for an unanswered ask: offline, timeouts, aborts and 5xx stay transient, so a dead network can never bounce a live visitor to sign-in (#251). Card-op queues survive the sign-in round trip (same user); an explicit sign-out purges the queue                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Offline failures read as offline, everywhere: one classifier
(`src/lib/errors/network.ts`) decides "this failure is the network's"
(the device's combined verdict, a rejected fetch, a failed route-chunk
import, a timeout — never a server answer). Since #254, what a warm
device shows for a session read's transport failure is its **saved
copy** (the user stays signed in on their own device); the offline page
(StatusPage `offline` with Retry) is the face for a read with nothing
saved — and it remains the face for a route load, a panel read, and any
write outside the outbox queues, whatever the device has cached. A
network failure never surfaces as the sign-in face, a crash, a generic
500, or the fetch layer's raw text (the reported journeys hold it:
`e2e/offline.spec.ts`, and #254's journeys in
`e2e/offline-foundation.spec.ts`).

## Offline capability matrix (ADR-0026)

What each action does with no connection.

| Action                                                        | Offline                                                                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Open a previously opened board                                | Local-only (cached)                                                                                                                   |
| Read cards, comments, board chat and activity saved here      | Local-only (cached, #260)                                                                                                             |
| Edit a card's title, description, priority, tags or assignees | Disabled, with the reason                                                                                                             |
| Create or rename a card, list or board                        | Disabled, with the reason                                                                                                             |
| Move, resolve or unresolve a card                             | Disabled, with the reason                                                                                                             |
| Comment on a card, post in board chat                         | Disabled, with the reason                                                                                                             |
| Delete a list; create or delete a board (dashboard)           | Disabled, with the reason                                                                                                             |
| Delete a card                                                 | Never — cards are undeletable (0059); resolve instead                                                                                 |
| Search                                                        | Local-only (warmed data); today: disabled with the reason (**shipped**, #255)                                                         |
| Card timeline                                                 | Disabled, with the reason                                                                                                             |
| Invites, roles, members, teams, access policy                 | Disabled, with the reason (**shipped**, #255)                                                                                         |
| Create or revoke an MCP connection                            | Disabled, with the reason (**shipped**, #255)                                                                                         |
| Profile, passkeys, account export/delete, push settings       | Disabled, with the reason (**shipped**, #255)                                                                                         |
| Open your profile (`/home/profile`)                           | Saved data paints — predownloaded, so also on a device that never visited it; changes disabled with the reason (**shipped**, #261)    |
| Open a teammate's profile (`/u/<id>`)                         | Saved data paints, or says it needs a connection — never "you don't share a workspace" (**shipped**, #261)                            |
| New workspace                                                 | Disabled with the reason (**shipped**, #261)                                                                                          |
| Sign in, accept an invite                                     | Online only                                                                                                                           |
| Reload the app (`/home`, `/b/`, `/w/`, `/p/`, `/t/`)          | Saved data paints (**shipped**, #254/#261); offline page only when nothing is saved                                                   |
| Sign out                                                      | Works (**shipped**, #254): device-local at once, with a warning when queued edits would be lost; the server session ends on reconnect |

A new feature adds its actions here with one of these classes.

## The offline queue (#256)

Offline is read only (ADR-0026), so the queue holds only writes that
were already being sent when the connection failed them, or that a weak
connection could not deliver.

Every queueable write enqueues a durable record in IndexedDB **before**
its dispatch (7-day TTL, 500-record cap with a warning at 400, purged on
explicit sign-out — never replayed under another account). Records carry
the op payload, a plain-text `summary` captured at enqueue ("Move #12
“Fix login” to “Done”"), and the `expected` state the user saw (#257's
conflict guard: a move's previous list, an update's previous field
values).

One drainer per browser (a Web Lock keyed by the signed-in user) sends
records in enqueue order, per entity; a create's durable id is resolved
into the records that follow it. Three senders share the lock: the open
board's drain, the authoring panels' (chat, card comments, the
dashboard) and the **app-wide drainer** mounted once from `App.tsx`,
which wakes on app start and every reconnect from any screen. A retryable
failure re-sends on the backoff schedule (1s doubling to a 60s cap,
equal-jittered — `lib/retry-policy.ts`). Background Sync is
deliberately NOT used (5 Dec decision: offline is read-only) — a
parked write re-drains on the page's own wakes (reconnect, focus,
visibility, the backoff timer). A record
whose authoring surface is live is never taken over (exactly-once: the
ACK deletes the record before the lock releases).

The public API (`src/lib/offline-queue.ts`) is what a queue panel (and
any surface) reads: `listQueue()`, `subscribeQueue(listener)`,
`cancelQueued(id)` (removes the op and its dependents), `dependentsOf(id)`,
and `retryQueued(id, { applyAnyway })` — `applyAnyway` drops the captured
`expected` state so the change applies over whatever the server now
holds. A refused record stays in the queue as `failed`/`conflict` with
its plain reason until retried or canceled — unless the refusal was
the first send of a fresh online action, whose record is deleted
instead (#267: the toast owns that one; the queue holds only changes
that already waited).

Cancelling is the user's choice, not a failed save: every surface drops
the change quietly (engine `cancel`), with no toast. What depends on a
cancelled create goes with it, including comments and moves on a card
that was never sent, and the panel lists them before asking.

The queue panel (#258, `QueuePanel.tsx`) is that API's one face,
mounted once at the app root and reading only it — never the session
memo (the queue is user-scoped inside the API; a signed-out device
sees an empty queue, so nothing renders, and no session read lands in
App's body). Two entries open it: the connection banner while offline
(its chip becomes the button the moment the queue holds a record; an
empty queue keeps the passive text) and a red chip at the same spot
while online with refused work — failed and conflict records never
send on their own, so they stay reachable after the banner is gone;
waiting work gets no online entry (the drainer owns it). The panel
lists every queued change with its plain sentence, its state as a
word (Waiting / Sending / Didn't send / Conflict — colour is never the
only signal) and, for refused work, its reason. Each item cancels
after a question (ADR-0047) that names the followers `dependentsOf`
finds, which would go with it, and refused work decides: Try again
(failed), Apply anyway (conflict, `applyAnyway: true`) or Discard. It
is a non-modal dialog: focus lands inside it on open, Escape and the ×
close it, it closes itself when the queue empties, and it works at
phone width and in dark mode. Its states are pinned in
`QueuePanel.test.tsx`; the banner-entry journey is in
`e2e/offline-read-only.spec.ts`.

## Telemetry

`install_choice`, `cache_hit` / `cache_miss` (per entity type),
`mutation_echo`, `sync_resync`, and perf marks as `page_open` /
`panel_open` (`src/lib/telemetry.ts`).

## Known gaps

- **Not every write is queued.** Access, role, invite, member, team and
  connection ops fail offline by policy (ADR-0022). Background Sync is NOT
  used for the drain (5 Dec decision: offline is read-only) — parked writes
  re-drain on the page's own wakes (reconnect, focus, visibility, the
  backoff timer).
  The pending-count half of A-42 shipped with #146
  (the banner and chip); the capability-matrix tooltips (its other
  half) remain open.
- **Only some surfaces are cached.** Search results and anything never
  opened aren't. "Offline-friendly reads" holds only for warmed views
  (audit A-16) — #254 extended the warmed set to the session reads
  (identity, workspaces, tokens, flags), so a warm reload paints
  signed-in; #259's predownload extends it to every workspace's
  screens bundle, the inbox and the 20 most recently updated boards.
  A board beyond that set, or fresh data changed since the last
  predownload, still has nothing to paint until it is opened. What
  IS guaranteed: a network failure surfaces as saved data or the
  offline page, never as a crash or a generic 500 — the boundary tiers
  (#118) route it through the shared classifier. An uncached detail
  open no longer shows a broken state either (#255): the board and
  connection routes gate on what's saved and paint the offline page
  with a way back — the team and tag routes still rely on the boundary
  alone until the same gate is wired there (follow-up card; their
  panels render empty-but-calm from the workspace cache today).
