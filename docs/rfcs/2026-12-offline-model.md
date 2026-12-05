# RFC: The offline model — capabilities, conflicts, queue, and security

**Type:** Plan · **Status:** Accepted (2026-12-04) · **Card:** #143 · **Author:** ASI1 Ultra (research sub-agent) · **Date:** 2026-12-04
**Owner:** Tejus Gupta <hello@tejusgupta.dev> · **Created:** 2026-12-04 · **Last verified:** 2026-12-04
**Describes:** target (the proposal; the "Current state" section is current)
**Review trigger:** the offline queue, the conflict policy, or the scope of cards #144–#151 changes
**Purpose:** Define what "offline-friendly" means in Orbit: which actions work offline, how conflicts resolve, what the queue guarantees, and how queued data is secured — the shared model cards #144–#151 implement.

## Summary

"Offline-friendly" becomes three explicit, testable behaviours:

1. A **capability matrix**: every user action is classified offline as
   _allowed-queued_, _allowed-local-only_, or _disabled-with-reason_.
2. A **conflict policy per op**: last-writer-wins by field for text edits,
   position rebase for moves, and reject-with-an-actionable-message for
   ops whose target was deleted, resolved, or denied while the user was
   offline.
3. **Queue semantics and security**: a persistent, user-scoped IndexedDB
   outbox with per-entity ordering, server-honoured `client_op`
   idempotency, a max age and a max size, purged on sign-out and drained
   only by the signed-in user.

The RFC does not change ADR-6's engine semantics; it adds the durability
gap ADR-6 explicitly left open and audit A-41 recorded. Implementation is
split across #144 (persistence + idempotency), #145 (backoff, Background
Sync, failure classification), and #146–#151 (pending UI, connectivity
detection, lie-fi shell, Playwright network matrix). MCP stays online-only.

## Motivation (problem + evidence)

The product claims offline-friendliness without defining it. The history:

- The README once claimed "Offline-friendly reads — IndexedDB paints
  every surface"; the audit marked it false because only warmed views are
  cached (A-16, `docs/process/audit-2026-12-01.md:36`). Today's README
  says the narrower, true thing: cached reads for boards and the
  workspace pages, network for the rest (`README.md:27`).
- `src/lib/offline-state.ts:13` still says "the outbox makes offline
  edits safe — the UI says so, it never says 'you can't'". But the
  outbox is an in-memory store per engine
  (`src/lib/sync/engine.ts`): a reload or tab close loses every queued edit.
  ADR-6's verification says exactly this
  (`docs/decisions/0006-outbox-semantics-unchanged.md:36`), audit A-41
  (`docs/process/audit-2026-12-01.md:81`) records it, and the feature
  spec warns "Don't claim offline editing is safe until #144 ships"
  (`docs/product/features/offline-and-pwa.md:87`).
- No retry/backoff, no Background Sync, no pending count (A-42,
  `docs/process/audit-2026-12-01.md:82`); navigations wait on the network
  with no timeout on lie-fi (A-43); connectivity is `navigator.onLine`
  only (A-44, `src/lib/offline-state.ts:22`).

Undefined questions the card asks, which this RFC answers:

- Which actions work offline, and which are disabled with a reason?
- What happens when a queued move conflicts with a peer's move; when the
  card was resolved meanwhile; when access was revoked?
- What does the queue guarantee (ordering, idempotency, age, size), and
  what happens to queued data on sign-out or account switch?

## Goals / non-goals

**Goals**

- One capability matrix per user action, with the offline class and the
  reason a disabled action shows.
- One conflict policy per registered op kind.
- Queue semantics: persistence, ordering, idempotency, max age, max size.
- Security rules for queued data (scoping, purge, what never queues).
- Document that MCP is online-only.
- State what the RFC assumes about the P3 entity store and the single
  write path (#129), and how the work splits across #144–#151.

**Non-goals**

- No CRDTs and no bought sync engine — ruled out by ADR-6
  (`docs/decisions/0006-outbox-semantics-unchanged.md:19`).
- No offline MCP (agents are online clients; see Agents).
- No offline auth or invite acceptance (server-owned flows).
- No offline access to surfaces never opened — the cache is the boundary
  (`docs/product/features/offline-and-pwa.md:93`).
- No new service-worker behaviour — the shell and its navigation
  fallback are shipped (`src/sw.ts:53`) and specified in the feature
  spec; the queue lives in the data layer, matching the research
  conclusion that the SW handles the shell and the data layer handles
  offline data (`docs/research/pwa-and-offline.md:29`).

## Current state (cite code)

All claims verified against the code on 2026-12-04, on branch
docs/143-offline-rfc cut from origin/preview.

**The engine and its outbox.** Each surface creates its own engine
(`src/lib/sync/engine.ts`). An op applies locally at once, guards its
entities, and is retired by the durable echo; the ACK is the server call's
resolution with a 10 s timeout (`src/lib/sync/engine.ts`). The ops list is an
in-memory Solid store (`src/lib/sync/engine.ts`): nothing survives a reload.
Failed ops keep the catalogue code the server raised
(`src/lib/sync/engine.ts`) and revert; retry re-applies and re-sends
(`src/lib/sync/engine.ts`). A new op on the same entity supersedes an
in-flight one — newest intent wins (`src/lib/sync/engine.ts`). Follow-ups
on provisional rows park behind a pending create's temp id
(`src/lib/sync/engine.ts`). A 20 s durable poll and a 5 s sweep are the
safety nets (`src/lib/sync/engine.ts`).

**What persists today.** The IndexedDB cache (`src/lib/cache.ts`) is
user-scoped by key prefix (`src/lib/cache.ts:176`), 300 entries with a
7-day TTL (audit A-38, `docs/process/audit-2026-12-01.md:73`), cleared on
sign-out (`src/lib/cache.ts:241`, called from
`src/components/UserMenu.tsx:376`), with a best-effort
`navigator.storage.persist()` (`src/lib/cache.ts:250`). The L2 entity
store is Phase 1 only — tags and `card_tags`
(`src/lib/entity-store.ts:12`) — with a write-through per tag row
(`src/lib/entity-store.ts:151`) and a sign-out `clear()`
(`src/lib/entity-store.ts:168`). The service worker serves the precached
shell for app routes when offline (`src/sw.ts:169`).

**`client_op` today.** The identity stamp exists on `cards`, `lists`
(`supabase/migrations/0012_client_op.sql`), `boards`
(`supabase/migrations/0013_boards_client_op.sql`), `card_comments`
(`supabase/migrations/0014_board_detail.sql:18`), and `board_messages`
(`supabase/migrations/0023_teams_org_numbers_workspace.sql:318`), and the
web write paths stamp it on creates — for example `createCard`
(`src/lib/boards/cards.ts`), `createList` (`src/lib/boards/lists.ts`),
`createBoard` (`src/lib/boards/board.ts`), `addComment`
(`src/lib/boards/comments.ts`), and `postBoardMessage`
(`src/lib/boards/chat.ts`). What the server actually honours:

- _Identity resolution_: a follow-up on a provisional row resolves the
  durable id by `client_op` (`src/lib/boards/cards.ts`); chat rows key the
  temp→durable swap by it (`src/lib/chat-rows.ts:41`); the workspace's
  board-create echo matches on it (`src/lib/workspace-ops.ts:458`); the
  card drawer re-opens by it (`src/components/board/route/create-board-ui.ts`).
- _Duplicate blocking_: `board_messages` only — a partial unique index
  (`supabase/migrations/0071_review_backstops.sql:30`). A replayed insert
  there fails on the index rather than double-posting.
- _No dedupe anywhere else_: `createCard` inserts without checking for an
  existing `client_op` (`src/lib/boards/cards.ts`), and the indexes on the
  other tables are not unique
  (`supabase/migrations/0012_client_op.sql:15`). A create retried after a
  lost ACK can insert twice. Updates and moves carry no `client_op` at
  all.

**Failure classification.** The catalogue has eight codes
(`src/lib/errors/catalogue.ts:16`), including `CONFLICT`, `NOT_FOUND`,
`FORBIDDEN`, `READ_ONLY`, and `RATE_LIMITED`; `retryable` is true only
for `RATE_LIMITED` (`src/lib/errors/catalogue.ts:114`). Transport-level
failures (offline, timeout) are not in the catalogue — the drainer needs
that class added by #145.

**Positions.** Moves send a fractional midpoint the server re-validates
and RLS-checks (`src/lib/boards/cards.ts`); the merge sorts by position
(`src/lib/sync/board.ts`); `unresolve_card` already heals a position that
collided with neighbours that moved (`src/lib/boards/cards.ts`). Chat and
comment order is server-assigned at insert (`src/lib/boards/comments.ts`,
`src/lib/boards/chat.ts`).

**Assumed base for this RFC:** ADR-6 (engine semantics locked),
ADR-5 (single write path, `docs/decisions/0005-single-write-path.md`),
ADR-1/ADR-2 (entity store), the network-state contract
(`docs/process/README.md` §7), and the frozen research
(`docs/research/pwa-and-offline.md`).

## Proposal

### The model in one paragraph

Offline, reads come from what the cache already holds and the UI says so
with the existing banner and watermark (`src/lib/offline-state.ts:45`).
Queued writes from the matrix land in a persistent IndexedDB outbox and
apply optimistically as they do today; when connectivity returns, one tab
(the Web Locks leader) drains the queue per entity in order, the server
resolves conflicts per the policy below, and each rejected op reverts and
shows a specific, actionable toast. Actions that need server truth —
access, invites, auth — are disabled with the reason, never queued.
MCP is online-only, unchanged.

### Capability matrix

Offline classes: **queued** (apply locally, persist, drain later),
**local-only** (works on cached data; anything new needs the network),
**disabled-with-reason** (the affordance is disabled and says why — per
the process contract, actions that can't work offline are disabled with
the reason, `docs/process/README.md` §7).

| User action                                                      | Offline class        | Note (current code)                                                                                                          |
| ---------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Open a previously opened board                                   | local-only           | paints from `board:<id>` cache; watermark chip shows last sync                                                               |
| Open a card, edit title/description/priority                     | queued               | `updateCard` patches only the given fields (`src/lib/boards/cards.ts`)                                                       |
| Assign/edit tags, assignees                                      | queued               | part of `update-card`; tags resolve by stable id in the entity store                                                         |
| Create a card / list / board                                     | queued               | creates already carry `client_op` (`src/lib/boards/cards.ts`); echo keyed by it                                              |
| Move a card (drag)                                               | queued               | fractional position, server re-validates (`src/lib/boards/cards.ts`)                                                         |
| Rename a list / board                                            | queued               | field patches, last-writer-wins                                                                                              |
| Comment on a card / post in board chat                           | queued               | seq is server-assigned at insert (`src/lib/boards/comments.ts`)                                                              |
| Resolve / unresolve a card                                       | queued               | RPCs raise catalogue errors with human text (`src/lib/boards/cards.ts`)                                                      |
| Delete a card / list                                             | queued (see Q3)      | rejection on a gone target is informative, not a failure                                                                     |
| Search                                                           | local-only (warmed)  | the page seeds from the `ws-detail:<id>` cache (`src/routes/search.tsx:64`); a fresh query offline fails with Retry          |
| Card timeline (events)                                           | disabled-with-reason | a direct network fetch, not cached (audit A-37, `docs/process/audit-2026-12-01.md:72`)                                       |
| Invite, revoke invite, member/role changes, teams, access policy | disabled-with-reason | access decisions need server truth; invites also send email (`src/lib/workspaces/invites.ts:18`)                             |
| Create/revoke an MCP connection                                  | disabled-with-reason | the spec already disables revocation offline with the reason (`docs/product/features/mcp-connections-and-permissions.md:89`) |
| Sign in, accept an invite                                        | online-only          | auth and invite acceptance are server flows                                                                                  |

The reason copy comes from the error catalogue's patterns
(`docs/standards/errors.md`); e.g. "Invites need the network — they'll be
here when you're back online."

### Conflict policy per op

The server is the single authority (ADR-6; the database echo is the only
retirement). No interactive merge UI: a solo-maintained product takes
predictable, documented losers over a conflict dialog.

| Op kind                                                                                  | Policy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Field edits (title, description, priority, board/list name)                              | Last-writer-wins **by field**. A queued op carries only the fields the user changed (`src/lib/boards/cards.ts`), so a peer's edit to a different field merges; the same field goes to whoever drains later.                                                                                                                                                                                                                                                                                                 |
| Tags / assignees                                                                         | Last-writer-wins on the set. The vocabulary itself lives in the entity store by stable id (`src/lib/entity-store.ts:31`), so a peer's new tag never disappears — only the card's membership set can be overwritten.                                                                                                                                                                                                                                                                                         |
| `move-card`                                                                              | **Position rebase.** The queued op stores (target list, fractional position). On drain: target list gone or card gone → reject with an actionable message; otherwise the server-side op re-midpoints the stored position between the card's _current_ neighbours when the neighbourhood moved, else applies it as-is. Precedent: `unresolve_card` already heals colliding positions (`src/lib/boards/cards.ts`). Two offline peers' moves both land; the merge sorts by position (`src/lib/sync/board.ts`). |
| Creates (`create-card`, `create-list`, `board-created`, `comment-created`, chat message) | Idempotent by `client_op`: a replay mints nothing new, and the echo retires the queued op by identity (`src/lib/chat-rows.ts:41`). Landing order is drain order, not send order (seq assigned server-side at insert).                                                                                                                                                                                                                                                                                       |
| Deletes                                                                                  | Reject with an actionable message when the target is already gone ("'Fix login' was deleted while you were offline — nothing to do"); treat as resolved, not retried.                                                                                                                                                                                                                                                                                                                                       |
| Target resolved meanwhile                                                                | Reject with the actionable pattern the resolve RPC already uses ("this card is resolved — unresolve it first", `src/lib/boards/cards.ts`); the move op needs the same check (a small server change, #144/#129 scope).                                                                                                                                                                                                                                                                                       |
| Access revoked meanwhile                                                                 | Reject, revert, and toast the specific reason — the process §8 copy ("Couldn't move 'Fix login' to Done — you no longer have edit access"). RLS-filtered reads surface as generic "not found" today (`src/lib/boards/cards.ts`); #145's classification must map them to the access message. The view then follows the durable snapshot's `denied` state (`src/lib/sync/board.ts`).                                                                                                                          |
| `update-board` / workspace policy ops                                                    | Workspace ops are disabled offline (matrix above), so no policy conflicts exist.                                                                                                                                                                                                                                                                                                                                                                                                                            |

Every rejection: revert the local apply, drop the queue entry (do not
retry a refusal), fire the existing failed-mutation telemetry with the op
kind, and show the catalogue-keyed toast (`src/lib/sync/engine.ts`).

### Queue semantics

- **Persistence.** A per-user IndexedDB store (the same open/upgrade
  pattern as `src/lib/cache.ts:72`), written on every `mutate` before the
  send, hydrated on boot. The queue stores the **registry payload** —
  kind plus the op's data — never the `OpSpec` closures
  (`src/lib/sync/types.ts`): on hydrate the engine rebuilds the spec from
  the registry by kind, which is why the queue operates on entity ops.
- **Ordering.** Drain in arrival order; ops on the same entity stay in
  that order (a create always precedes the edits parked behind it,
  `src/lib/sync/engine.ts`); ops on different entities are independent
  (ADR-6). Within a session the engine's supersede rule already collapses
  same-entity intent (`src/lib/sync/engine.ts`), so the queue never grows a
  stale intermediate edit the user replaced.
- **Idempotency.** Every queued op carries a `client_op` id. The server
  must honour it on creates: lookup-before-insert or a partial unique
  index with `on conflict do nothing`, then resolve by `client_op` — the
  `board_messages` pattern (`supabase/migrations/0071_review_backstops.sql:30`)
  extended to `cards`, `lists`, `boards`, and `card_comments`. Field
  patches are replay-safe by construction (same value written); moves are
  single-key writes.
- **Max age: 7 days** (recommended, Q1). An op older than the limit
  fails with an actionable message ("This change is too old to sync
  safely — make it again if you still want it"), never silently drops.
  Matches the cache's 7-day TTL and the invite expiry window
  (`src/lib/workspaces/invites.ts:135`).
- **Max size: 500 ops** (recommended, Q2), in the spirit of the engine's
  512-entry caps (`src/lib/sync/engine.ts`). On overflow the oldest ops fail
  with the same actionable message; the pending UI (#146) warns at 400.
- **Drainer.** One tab drains: Web Locks leader election — MDN documents
  the API as baseline-widely-available and names exactly this use ("only
  one tab is syncing data between the network and IndexedDB";
  <https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API>,
  fetched 2026-12-04). Retry with capped exponential backoff (#145).
  Background Sync was considered as an opportunistic wake-up but is
  deliberately NOT used (5 Dec decision: offline is read-only — the
  page-side drainer's wakes are the whole story; the API is also
  Chromium-only, MDN labels the Background Synchronization API
  limited-availability,
  <https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API>,
  fetched 2026-12-04).
- **Failure classification.** #145 adds the transport class (offline,
  timeout, 5xx) next to the catalogue's refusal codes, keyed on the
  catalogue's `retryable` flag (`src/lib/errors/catalogue.ts:114`):
  transport failures retry with backoff; catalogue refusals reject per
  the policy above.
- **Cross-version.** Ops persisted by an older build must still drain
  after an update (the SW update flow already waits for the outbox,
  `docs/product/features/offline-and-pwa.md:45`). An op kind the draining
  build no longer registers fails with an actionable message — kept op
  kinds stay replayable (L3 rule 5, `docs/architecture/layers/l3-sync.md:56`).

### Security of queued data

- **Scope.** The queue is device-local IndexedDB, origin-scoped,
  namespaced per user id exactly like the cache (`src/lib/cache.ts:176`),
  so user B's session can never see or drain user A's queue. Defense in
  depth: even a wrongly-scoped entry would send under the signed-in user
  through `requireUser` + RLS (`src/lib/boards/helpers.ts`).
- **Purge.** Explicit sign-out purges the queue, mirroring `cacheClear`
  (`src/lib/cache.ts:241` via `src/components/UserMenu.tsx:376`) and the
  entity store's `clear()` (`src/lib/entity-store.ts:168`). Session expiry
  **keeps** the queue — sign back in at the same URL and drain, per the
  network-state contract's session-expired row (`docs/process/README.md`
  §7).
- **No secrets in the queue.** Entries are entity payloads (titles,
  bodies, positions, ids). The session is never serialized into the
  queue; the drainer uses the live session.
- **What never queues.** Access decisions (invites, roles, removals,
  MCP grants) are disabled offline, so the queue can never carry an
  access change that would land after the actor lost the right to make
  it.
- **Eviction.** Unsynced work is the user's only copy: the queue inherits
  the cache's persistence posture (`navigator.storage.persist()`,
  `src/lib/cache.ts:250`) and the quota evidence in the research
  (`docs/research/pwa-and-offline.md:167`).

### Agents (MCP)

MCP is online-only and stays that way. The MCP server is a Deno edge
function (`supabase/functions/mcp/`); agent clients hold tokens and make
synchronous calls — there is no browser, no IndexedDB, no service worker
to queue into. The feature spec already records it: "MCP surface: None.
Agents are online clients" (`docs/product/features/offline-and-pwa.md:62`).
An agent offline gets the transport failure its client shows; nothing
about the queue changes MCP permissions or scope.

### Data model (tables, RLS, events)

No new tables. The queue is client-side. The only schema change is
idempotency (below); RLS is untouched — queued ops drain as ordinary
signed-in writes and fail closed at RLS exactly as online ones do.

### API surface (server fns, MCP ops)

- Each create op dedupes by `client_op` (or fails closed on a unique
  index and re-resolves), returning the durable row so follow-ups send
  without waiting for the echo (`src/lib/sync/types.ts` already supports
  ACK-based id resolution).
- The move op gains the resolved-target check (reject on resolved, per
  the conflict policy).
- No new MCP ops and no MCP behaviour change.

### Client (store entities, selectors, views)

The queue hydrates through the existing engine: on boot, each surface's
engine replays its queued ops' applies into the store and re-arms their
sends. The pending UI (#146) reads the queue length for the
"Offline — N changes will sync" banner the contract requires
(`docs/process/README.md` §7). Connectivity detection (#147 in the
#146–#151 range) replaces the banner's `navigator.onLine`-only signal
(`src/lib/offline-state.ts:22`) — the queue itself does not trust it: it
drains on any sign of connectivity and lets the send's own failure
classify.

### Network & failure behaviour

Maps to the five contract states (`docs/process/README.md` §7): offline
= matrix + queue + banner with count; lie-fi = shell fallback
(`src/sw.ts:169`) + queue keeps accepting; reconnecting = ordered drain,
server-side conflict resolution, actionable toast per rejected op;
session expired = queue kept, sign-in in place, drain on return. The
Playwright network matrix (#146–#151 range) proves each state and each
conflict policy row.

### Dependencies and the card split

**What this RFC assumes about the P3 entity store and #129:**

- The queue operates on **registry ops** (`src/lib/board-ops.ts`,
  `src/lib/workspace-ops.ts`), so it assumes #134's payload move is done
  or in flight the same way: guards and payload keyed by entity, per
  L3's target (`docs/architecture/layers/l3-sync.md:59`). If #134 slips,
  #144 persists the current payloads unchanged — the model holds, only
  the keying is coarser.
- Server-side idempotency and the move-target check belong in the
  **per-op functions of the single write path** (#129, ADR-5) so web and
  MCP share them. Until the web side calls per-op functions (today it
  writes tables directly, `docs/decisions/0005-single-write-path.md:41`),
  the dedupe lands in the web server fns and moves with #129. The RFC's
  model does not change with the code location.

**The split this RFC is the shared model for:**

- **#144** implements persistence, the Web Locks drainer, and
  server-honoured `client_op` idempotency (this RFC's Queue semantics +
  Migration).
- **#145** implements backoff and the transport-vs-refusal failure
  classification (this RFC's Queue semantics · Drainer + Failure
  classification). It originally shipped Background Sync registration
  too; the 5 Dec decision dropped it — offline is read-only, so the
  page-side drainer's wakes are the whole story and no `sync` handler
  exists in `src/sw.ts`.
- **#146–#151** implement the pending UI and count, heartbeat
  connectivity detection, the lie-fi navigation timeout, and the
  Playwright network matrix (this RFC's Network & failure behaviour).
  The service-worker shell itself is already shipped (`src/sw.ts`).

## Alternatives considered

- **CRDTs** — give conflict-free merges but move authority into the
  document; rejected by ADR-6
  (`docs/decisions/0006-outbox-semantics-unchanged.md:20`), and Orbit's
  conflict surface is exactly position/ordering, already handled by
  fractional positions plus LWW.
- **A bought sync engine** — would discard the engine ADR-6 calls the
  asset; rejected (ADR-6, ADR-9).
- **localStorage for the queue** — ~5 MB, synchronous, no structured
  clone of the payloads; IndexedDB is already the substrate
  (`src/lib/cache.ts:72`).
- **Queue everything (invites, roles, access)** — rejected: access
  changes are security decisions the server must authorize at drain time
  anyway, and a queued grant that lands after revocation is a
  vulnerability shaped like a feature.
- **Per-field version clocks** — finer merges than LWW-by-field, at the
  cost of a version column, merge UI, and migration for every editable
  entity; the documented loser (this field later) is cheaper than the
  machinery for a solo-maintained product.

## Security & isolation review

- RLS remains the only security gate: queued ops are ordinary writes by
  the signed-in user; a revoked editor's whole queue rejects at RLS with
  the actionable access message.
- The queue never carries credentials and never carries an access
  decision (matrix).
- User scoping plus sign-out purge means no queued draft outlives its
  user on a shared device; a different user's sign-in neither sees nor
  drains the previous user's queue.
- The unique-index route to idempotency fails closed: a duplicate insert
  raises rather than double-landing; the drain path re-resolves by
  `client_op`, which RLS already gates (`src/lib/boards/comments.ts`).

## Performance budget & measurement plan

- Drain cost: one server-fn call per op (unchanged), serialized per
  entity, with capped backoff — the poll budget is untouched
  (`src/lib/sync/engine.ts`).
- Hydration: one IndexedDB cursor on boot; the queue write is one `put`
  per mutation.
- Measurement: `mutation_echo` already samples every retire/fail
  (`src/lib/sync/engine.ts`); #144 adds a drained-offline flag so the
  offline path's success rate is visible in the same dashboard
  (`docs/runbooks/observability.md`). The Playwright network matrix
  (#146–#151 range) gates the conflict rows before release; budgets per
  `docs/standards/performance-rules.md`.

## Migration & rollout (expand → migrate → contract) and rollback

1. **Expand:** add partial unique indexes on `client_op` for `cards`,
   `lists`, `boards`, `card_comments` — mirroring `board_messages`
   (`supabase/migrations/0071_review_backstops.sql:30`), each preceded by
   the same keep-one dedupe guard that migration used for pre-existing
   duplicates. Never edit a merged migration; one new migration.
2. **Client:** ship the queue, drainer, and pending UI behind a flag per
   the flags standard (`docs/standards/feature-flags-and-ui-playground.md`),
   with the SW update flow already outbox-aware
   (`docs/product/features/offline-and-pwa.md:45`).
3. **Contract:** once the matrix is proven by the network matrix tests,
   retire the flag; the feature spec's "don't claim offline editing is
   safe" caveat is removed in the same PR as the claim flips.
4. **Rollback:** flag off stops draining; queued entries persist until
   drained, aged out, or purged by sign-out. A code revert does not
   revert the indexes; they are additive and inert without the client
   queue.

## Open questions

All answered: the maintainer accepted each recommendation on 2026-12-04.

1. **Queue max age?** → **7 days**, matching the cache TTL and invite
   windows; older ops fail with an actionable message.
2. **Queue max size?** → **500 ops**, warn at 400 in the pending UI;
   overflow fails the oldest with the same actionable message.
3. **Deletes offline: queued or disabled?** → **Queued**, with the
   informative already-gone rejection; deleting is reversible intent and
   the rejection costs one toast.
4. **Idempotency mechanism?** → **Partial unique indexes + `on conflict`
   then resolve by `client_op`** (the `board_messages` pattern), landing
   in the per-op functions of #129 — a constraint cannot be forgotten the
   way a lookup can.
5. **Move replay: stored position or drain-time rebase?** → **Drain-time
   rebase** (re-midpoint against current neighbours, healing like
   `unresolve_card`), with apply-as-stored as the simpler fallback if the
   server change slips; both beat a conflict dialog.
6. **Expiry vs sign-out boundary?** → **Keep the queue on session
   expiry, purge only on explicit sign-out**, exactly as the
   network-state contract already states (`docs/process/README.md` §7).

## Decision (filled when accepted → becomes ADR-NNNN)

Accepted by the maintainer on 2026-12-04 with the recommended answer to
every open question. Recorded as
[ADR-0022](../decisions/0022-offline-model.md); the capability matrix is
in the [offline and PWA feature spec](../product/features/offline-and-pwa.md).
