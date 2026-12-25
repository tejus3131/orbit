# L1 — Transport

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-08  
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
3. **Scope every subscription.** No `postgres_changes` binding is left in
   `src/` (#296). If one ever returns it needs a server-side `filter`:
   `pnpm check:realtime` fails an unfiltered binding and there is no
   allow-list. Migration 0095 is the pattern for a table with no column to
   filter by (a trigger-maintained `board_id`), and it set
   `REPLICA IDENTITY FULL` where a DELETE must carry the row's scope
   (#232; pinned in `supabase/tests/04_invariants.test.sql`).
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
   browser channel that isn't private. **Authorization is evaluated at
   join time**, so presence and the relay carry a version in the topic
   name (`presence-board-<id>:<v>`, `ws-relay-<id>:<v>`; migration 0136,
   `src/lib/rt/versioned-channel.ts`): removing access bumps the version
   and an older version is refused. One sender still
   uses the unversioned `ws-relay-<id>` name, which 0136 also admits for
   workspace members: the one-off member announcements (`sendOneOffOp`,
   `src/lib/workspace-relay.ts`). Open pages listen on the versioned name.
9. **Data topics are receive-only and live in one module** (ADR-0030,
   D1/A6). A browser channel on the data-topic grammar
   (`board:<id>:<v>`, `workspace:<id>:<v>`, `user:<uid>`) may exist only
   in the v2 transport module (`src/lib/rt/connection.ts`) — ref-counted
   per topic on the shared browser client, version-read before join,
   rotated by the durable poll, refused joins surfaced (never silently
   retried), revision gaps answered by exactly one catch-up call. Nothing
   anywhere sends on a data-topic channel: only database triggers do
   (A1 — `realtime_topic_allows` never admits the grammar).
   `pnpm check:realtime` enforces both halves.

   **Versions are asked once per page** (`src/lib/rt/topic-versions.ts`).
   Every consumer of a versioned topic, presence and the relay included,
   polls on one shared clock and shares one request: every 20 s, every 60 s
   in a hidden tab, and at once on a return after a longer absence. Don't add
   a timer of your own. A hidden tab may ask less often but may not stop:
   presence and the relay travel between browsers, so a tab on an old topic
   stays visible to the person whose removal rotated it.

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
   dead the moment the version bumps.

   The bumps themselves (migration 0129; ADR-0030 D5, rule A4): a
   security-definer helper upserts the scope's version row — landing at
   2 when no row exists, since a missing row READS as version 1 — and
   sends a data-less `rotate` notice (`{"type":"rotate"}`, exception-
   guarded: a failed send never aborts the write) on the OLD topic
   name. AFTER row triggers fire it on every access-removal path:
   `team_members` delete (leaving is a person seat going), the demoting
   owner/admin → member role change on the person team, and
   `board_access` delete or edit → view reduction — so team deletes and
   account deletion rotate through their cascades. A dying or dead
   workspace is skipped. Granting never bumps: no INSERT
   trigger, and the UPDATE triggers admit only the reducing transition.
   Presence and the workspace relay version the same way (D5): the same
   paths bump 'presence' and 'relay' scope rows.

   The broadcast half of the data topics (ADR-0030 D2's payload table;
   migrations 0130–0133, then 0134): AFTER row triggers `realtime.send`
   typed envelopes — full row + `rev` where the topic's audience is at
   least as wide as the table's SELECT policy, an **id-only notice**
   `{entity, id, op}` where it is not — exception-guarded (a failed send
   never fails the write, A3) and private (the topic is served through
   RLS-authorized subscription only). The **personal topic**
   `user:<uid>` (migration 0134, RT06) carries the id-only notices that
   replace the former `notificationsStream` and
   `myMembershipWatch` server producers (both removed by #296): notifications for their recipient, a member's OWN
   workspace_members changes, and workspace_invites addressed to them
   (create, revoke, and accept-elsewhere — the invitee's email resolves
   to their profile), and — migration 0139, card #296 — the owner's own
   `user_profile` notice (theme, name, avatar changed on any
   device; the owner's targeted read of their own row is the truth). The user scope is unversioned and its notices
   carry no `rev` (the targeted RLS-scoped read is the truth), so it is
   keyed by the user's own uid and **a workspace removal cannot revoke
   it**: the same transaction that rotates the workspace and board
   topics (0129) still lands the removal notice on the removed person's
   personal topic. `workspaces` is NOT assigned to the personal topic
   (the ADR's payload table sends it on the workspace topic only).

## Known violations

_Describes: current. Verified against the code on 2026-12-07._ The
sections above are the **target** contract. This table lists where today's
code breaks it, and the board card that fixes each one. A PR must not add
a row here. A PR that fixes one removes its row.

| Violation | Path | Fixing card |
| --- | --- | --- |
| More than one board + one workspace topic per viewer: a board viewer holds the v2 board, workspace and personal topics plus two browser channels (presence, workspace relay), and each consumer of the personal topic (inbox, dashboard, theme and membership watch in `user-watch.ts`) builds its own transport instance on `user:<uid>`. Every channel multiplexes on the one `browserClient()` WebSocket, so the viewer holds exactly one socket; folding the channels into one hub is the open part. | `src/lib/rt/connection.ts`, `src/lib/presence.ts`, `src/lib/workspace-relay.ts`, `src/lib/rt/user-watch.ts` | #133 |

## Worked example — the tag rename (target: after Phase 4)

`tags` change (workspace-filtered) → decode →
`{entity:'tag', id, op:'update', patch:{name}}` → one broadcast on the
workspace topic. Every viewer's store applies it in the same frame. No
snapshot, no refetch, no resync.
