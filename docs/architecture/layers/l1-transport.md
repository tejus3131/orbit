# L1 — Transport

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-01  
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
   `tags` handler) are review blockers — with one named pattern: the
   card-side join tables (`card_tags`, `card_assignees`, `card_comments`)
   carry no `board_id` to filter by, so the board topic binds them
   unfiltered and filters by the snapshot's card set at the fold (the
   phase-4 digest). The cost is stated and accepted: the binding hears
   comment activity on any visible card across the viewer's boards and
   wakes the topic for an empty digest. A board column on those tables
   (denormalized scope) would close it if the wake cost ever shows.
4. **One connection per scope, reused** (performance-rules 4). Opening a
   panel subscribes to cached data; it never creates a channel.
5. **Every topic carries the revision** so clients can ask "what changed
   since N".
6. **The escape hatch is here** (ADR-10): when the connection ceiling
   bites, a Durable Objects hub replaces this layer's internals — nothing
   above L1 changes.

## Known violations

_Describes: current. Verified against the code on 2026-12-01._ The
sections above are the **target** contract. This table lists where today's
code breaks it, and the board card that fixes each one. A PR must not add
a row here. A PR that fixes one removes its row.

| Violation | Path | Fixing card |
| --- | --- | --- |
| Unfiltered bindings (rule 3), beyond the named card-side join-table exception: `boardsStream` binds six tables with no filter; `boardStream` binds `team_members` unfiltered; `workspaceStream` binds `board_access`, `team_members` and `board_team_access` unfiltered; `myMembershipWatch` binds `workspaces` UPDATE unfiltered; the tag page binds `board_messages`, `card_comments` and `card_tags` unfiltered. | `src/lib/boards.ts:164`, `src/lib/boards.ts:447`, `src/lib/workspaces.ts:364`, `src/lib/workspaces.ts:549`, `src/routes/w/[workspaceId]/tags/[tagId].tsx:241` | #126 |
| More than one board + one workspace topic per viewer: a board viewer holds 3 server `live()` producers (`boardStream`, `workspaceStream`, `notificationsStream`) plus 3 browser channels (presence, workspace relay, theme). Each producer has its own Supabase socket. | `src/lib/boards.ts:367`, `src/lib/workspaces.ts:364`, `src/lib/notifications.ts:109`, `src/lib/presence.ts:49`, `src/lib/workspace-relay.ts:30`, `src/components/ThemeSync.tsx:53` | #133 |
| Delivery is `postgres_changes` into per-viewer producers that re-yield whole snapshots, not typed row events on shared topics. `workspaceStream` and `boardsStream` re-fetch on every bound change (a tag rename included). | `src/lib/workspaces.ts:364`, `src/lib/boards.ts:153` | #133 |
| A one-row change emits `resync` (rule 2): any `team_members` row change resyncs every open board. | `src/lib/boards.ts:447` | #126 |
| A surface opens its own channel (rule 4): the tag page subscribes `tag-events:<workspace>` and re-fetches its feed window. | `src/routes/w/[workspaceId]/tags/[tagId].tsx:241` | #133 |

## Worked example — the tag rename (target: after Phase 4)

`tags` change (workspace-filtered) → decode →
`{entity:'tag', id, op:'update', patch:{name}}` → one broadcast on the
workspace topic. Every viewer's store applies it in the same frame. No
snapshot, no refetch, no resync.
