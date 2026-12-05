# L1 — Transport

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-06  
**Describes:** target (Owns, May not, Rules, worked example) + current (Known violations)  
**Review trigger:** the L1 boundary or event shape changes  
**Purpose:** The L1 contract: typed row events between server and store.

Moves typed row events between the server and the store. Knows connections;
knows nothing about what the entities mean.

## Owns

- Scoped topics: **one board topic, one workspace topic per viewer**
  (ADR-3, Phase 4). New topics require an ADR — the connection budget is
  the constraint (Supabase free: 200 concurrent connections).
- Subscriptions, reconnection, the reconnect contract (first value
  current, never behind)
- The app-wide connectivity signal's transport inputs (card #147): the
  realtime socket's state is one of three signals combined in
  `src/lib/offline-state.ts` (with the browser's online/offline events
  and the `HEAD /api/health` heartbeat, public + no-store + no database
  work) into online / degraded / offline. The heartbeat fires only when
  browser and socket disagree, or after a failed probe — a healthy
  socket means zero heartbeat traffic. The socket is observed from the
  shared browser client (no per-surface wiring), and nothing above L1
  needs to know how.
- Event decode: realtime payloads → typed `ChangeEvent`s
- The session-before-subscribe rule (the boardStream lesson: the session
  must be resident before the channel connects, or RLS silently filters
  everything to nothing)
- Loud failure: rejected bindings arrive as `system` errors after the join
  reply — log them (the hard-won lesson, kept)

## May not

- Know entity semantics: no "what a rename means", no view assembly, no
  fetching of join rows. It ships rows and deltas; L2/L3 interpret them.
- Create a topic per surface or per entity — that multiplies connections.

## Rules

1. **Ship rows, not triggers.** A `card_tags` change ships the join row; a
   `tags` change ships the row + patch. `card-touch` (a refetch) is the
   exception, not the mechanism.
2. **`resync` is a fallback** — visibility-shaping changes and the drift
   bound only. A one-row change that emits `resync` is a bug (the canonical
   test).
3. **Scope every subscription.** Unfiltered table subscriptions (the old
   `tags` handler) are review blockers — with **no exceptions**: every
   `postgres_changes` binding carries a server-side `filter`. Migration
   0095 closed the last honest gap: the card-side join tables
   (`card_tags`, `card_assignees`, `card_comments`, `card_counters`)
   carried no column to filter by, so the board topic bound them
   unfiltered and folded by the snapshot's card set — they now carry a
   trigger-maintained `board_id` and bind `board_id=eq.<board>` like
   the rest (workspace-shaped rows filter on their `workspace_id`,
   personal rows on their `user_id`). The trigger recompute is the
   integrity story: a writer cannot null or retarget the column, and
   the parent scope keys (`boards.workspace_id`, `teams.workspace_id`,
   `cards.board_id`) are immutable once set. `pnpm check:realtime`
   enforces the rule (preflight): an unfiltered binding fails the
   build, and there is no allow-list — a table that genuinely cannot
   be scoped needs a migration first (0095 is the pattern), not an
   exemption.
   **DELETEs need the row's scope.** Realtime evaluates a binding's
   filter server-side, but a DELETE's old record carries only the
   primary key unless the table runs `REPLICA IDENTITY FULL` — a filter
   on a non-key column (`workspace_id`, `user_id`, the join tables'
   `board_id` …) then cannot evaluate and the event is dropped (the
   #232 lesson: resolved access requests lingered in admins' bells).
   Any table whose DELETEs must pass a non-key filter runs FULL
   (migration 0095 set the set; pinned in
   `supabase/tests/04_invariants.test.sql`). Key-only filters (the tag
   page's `tag_id`, a PK column) evaluate out of the PK and stay
   DEFAULT; `card_comments` and `card_counters` stay DEFAULT too —
   their only DELETEs are purge cascades behind cards, which the cards
   binding (FULL since 0001) already carries.
4. **One connection per scope, reused** (performance-rules 4). Opening a
   panel subscribes to cached data; it never creates a channel.
5. **Every topic carries the revision** so clients can ask "what changed
   since N". For the board scope the answer is the `changes_since_board`
   RPC (migration 0135, card #280): change-log entries past N with each
   changed row as it is now, folded through the same fold as live
   events; beyond the bound or before the replayable window it answers
   "snapshot" and the client re-snapshots. A **workspace-scope gap
   re-snapshots** — that is acceptable there by design (the workspace
   surface's drift bound is its own revision poll) until the workspace
   catch-up card builds the equivalent RPC.
6. **A live producer never mutates a previously yielded object** (#243).
   The live wire serializes every yield of a connection through ONE refs
   table and re-serves the first-walk clone for any object identity it
   has already walked — an in-place mutation is invisible on the wire
   while the fresh top-level revision still arrives, so a pure viewer
   never repaints (or a refetch's paint reverts on the next push).
   Changed content must land under a NEW identity (a touched card
   becomes a new card object; a renamed chip a new chip in a new tags
   array); untouched objects keep theirs — a content-equal ref is both
   correct and the wire's cheapest payload. The board fold
   (`src/lib/board-fold.ts`) is the worked example; its unit tests pin
   the identity split.
7. **The escape hatch is here** (ADR-10): when the connection ceiling
   bites, a Durable Objects hub replaces this layer's internals — nothing
   above L1 changes.
8. **Browser channels are private and authorized by RLS** (migration
   0102). The browser's broadcast/presence channels — board presence +
   the drag/op relay (`src/lib/presence.ts`), the workspace op relay
   (`src/lib/workspace-relay.ts`), the tag feed, the theme channel —
   join with `config: { private: true }`, and two policies on
   `realtime.messages` (select to receive, insert to send, both for
   `extension in ('broadcast','presence')`) authorize the join by
   topic: board topics need `user_board_access(<id>)`, workspace topics
   `user_workspace_role(<id>)`, a user's own topic only that user, and
   anything malformed or unknown is denied, never raised
   (`public.realtime_topic_allows`). The realtime server evaluates the
   policies when the channel joins — with a rolled-back query per
   feature — so the access token must be on the socket BEFORE
   `subscribe()` (the session-before-subscribe rule; see
   `realtimeAuthToken` in `src/lib/supabase-client.ts`), and a refused
   join degrades quietly: presence, ghosts and relay hints simply don't
   light up, the page stays functional. `pnpm check:realtime` fails a
   browser channel that isn't private. Two gaps remain by design:
   **authorization is evaluated at join time** — a member removed
   mid-session keeps their joined channel until their token expires or
   is refreshed. For the versioned data topics below, migration 0129's
   revocation triggers close this: the removal transaction itself
   retires the old topic name. The unversioned browser topics above
   (presence, the workspace relay) still live with the gap until their
   versioned client join lands (card #284, PR b), and
   `postgres_changes`-only channels need no `realtime.messages` policy —
   their row events are authorized per-event by the underlying tables'
   RLS, private and public alike. The server producers still join public
   channels, so the project's "Allow public access" setting stays on until
   they are private or gone.
9. **Data topics are receive-only and live in one module** (ADR-0030,
   D1/A6). A browser channel on the data-topic grammar
   (`board:<id>:<v>`, `workspace:<id>:<v>`, `user:<uid>`) may exist only
   in the v2 transport module (`src/lib/rt/connection.ts`) — ref-counted
   per topic on the shared browser client, version-read before join,
   rotated by the durable poll, refused joins surfaced (never silently
   retried), revision gaps answered by exactly one catch-up call. Nothing
   anywhere sends on a data-topic channel: only database triggers do
   (A1 — `realtime_topic_allows` never admits the grammar).
   `pnpm check:realtime` enforces both halves. (The v1 server producer's
   unversioned public `board:<id>` postgres_changes channel in
   `src/lib/boards/stream.ts` is not a data topic — the grammar's
   version suffix is what the check keys on.)

   **Data topics are receive-only** (migration 0128; ADR-0030 D1). The
   data topics `board:<id>:<v>`, `workspace:<id>:<v>` and `user:<uid>`
   are gated by a separate, select-only policy on `realtime.messages`
   (`realtime_data_topics_read`, extension `broadcast` only) through
   `public.realtime_topic_version_allows`: the topic must be well-formed,
   at the scope's current version (`public.realtime_topic_versions` —
   one row per scope, bumped by database triggers in the same
   transaction as the access change that removes someone; a missing row
   reads as version 1), and the caller must have access through the same
   membership helpers the browser gate uses. Nothing is ever sendable on
   a data topic: `realtime_topic_allows` — which also feeds the write
   policy — knows the browser topics only, so an authenticated send on a
   data topic is refused, and the two gates are deliberately disjoint
   (a topic failing both cannot join). The version column closes the
   join-time gap for data topics: a removed member's old topic name is
   dead the moment the version bumps, where the unversioned browser
   topics above still live with it.

   The bumps themselves (migration 0129; ADR-0030 D5, rule A4): a
   security-definer helper upserts the scope's version row — landing at
   2 when no row exists, since a missing row READS as version 1 — and
   sends a data-less `rotate` notice (`{"type":"rotate"}`, exception-
   guarded: a failed send never aborts the write) on the OLD topic
   name. AFTER row triggers fire it on every access-removal path:
   `workspace_members` (delete, and the demoting owner/admin → member
   role change), `board_access` and `board_team_access` (delete, and
   the edit → view reduction), `team_members` delete, and the
   `boards.owner_id` handover — so team deletes, account deletion and
   workspace deletes rotate through their cascades, and a dead scope
   (its row already gone) is skipped. Granting never bumps: no INSERT
   trigger, and the UPDATE triggers admit only the reducing transition.
   Presence and the workspace relay version the same way (D5): the same
   paths bump 'presence' and 'relay' scope rows, while the browser
   grammar stays unversioned until the versioned client join (PR b).

   The broadcast half of the data topics (ADR-0030 D2's payload table;
   migrations 0130–0133, then 0134): AFTER row triggers `realtime.send`
   typed envelopes — full row + `rev` where the topic's audience is at
   least as wide as the table's SELECT policy, an **id-only notice**
   `{entity, id, op}` where it is not — exception-guarded (a failed send
   never fails the write, A3) and private (the topic is served through
   RLS-authorized subscription only). The **personal topic**
   `user:<uid>` (migration 0134, RT06) carries the id-only notices that
   replace the `notificationsStream` and `myMembershipWatch` server
   producers: notifications for their recipient, a member's OWN
   workspace_members changes, and workspace_invites addressed to them
   (create, revoke, and accept-elsewhere — the invitee's email resolves
   to their profile). The user scope is unversioned and its notices
   carry no `rev` (the targeted RLS-scoped read is the truth), so it is
   keyed by the user's own uid and **a workspace removal cannot revoke
   it**: the same transaction that rotates the workspace and board
   topics (0129) still lands the removal notice on the removed person's
   personal topic. `workspaces` is NOT assigned to the personal topic
   (the ADR's payload table sends it on the workspace topic only).

## Known violations

_Describes: current. Verified against the code on 2026-12-03._ The
sections above are the **target** contract. This table lists where today's
code breaks it, and the board card that fixes each one. A PR must not add
a row here. A PR that fixes one removes its row.

| Violation | Path | Fixing card |
| --- | --- | --- |
| More than one board + one workspace topic per viewer: a board viewer holds 3 server `live()` producers (`boardStream`, `workspaceStream`, `notificationsStream`) plus 3 browser channels (presence, workspace relay, theme). Each producer has its own Supabase socket. | `src/lib/boards/stream.ts`, `src/lib/workspaces/streams.ts:20`, `src/lib/notifications.ts:109`, `src/lib/presence.ts:49`, `src/lib/workspace-relay.ts:30`, `src/components/ThemeSync.tsx:53` | #133 |
| Delivery is `postgres_changes` into per-viewer producers that re-yield whole snapshots, not typed row events on shared topics. `workspaceStream` and `boardsStream` re-fetch on every bound change — except the one the canonical test watches: a tag rename rides the workspace relay's targeted `tag-changed` op (#243), and `workspaceStream` binds tag INSERTs only. The remaining snapshot-yield changes still wait on #133. | `src/lib/workspaces/streams.ts:20`, `src/lib/boards/stream.ts` | #133 |
| A surface opens its own channel (rule 4): the tag page subscribes `tag-events:<workspace>` and re-fetches its feed window. | `src/routes/w/[workspaceId]/tags/[tagId].tsx:241` | #133 |

## Worked example — the tag rename (target: after Phase 4)

`tags` change (workspace-filtered) → decode →
`{entity:'tag', id, op:'update', patch:{name}}` → one broadcast on the
workspace topic. Every viewer's store applies it in the same frame. No
snapshot, no refetch, no resync.
