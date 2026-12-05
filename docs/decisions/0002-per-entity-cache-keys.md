# ADR-0002: Per-entity cache keys

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** partial

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-05

## Context

`cache.ts` stored whole snapshots under view-shaped keys; the same card
existed in the board snapshot, the chat cache, and the comment cache —
three copies to invalidate.

## Decision

IndexedDB keys become `type:id` per entity (plus join rows and bounded
stream pages). The existing cache module survives — re-keyed, same LRU/TTL
posture, same "never blocks the open" rules.

## Consequences

Entity survives navigation; one write updates every consumer. Cache version
bumps wipe per shape change (unchanged). Stream pages (chat: 100,
comments: 30) stay bounded per performance-rules 11.

## Verification

Done when no `cachePut` call uses a view-shaped key.

State on 2026-12-05: **partial.** Tags write through as `tag:${id}`
(`src/lib/entity-store.ts`), and #135 extended the same posture to the
rest of the store's entities — `card:${id}`, `list:${id}`,
`member:${id}`, `team:${id}` — plus the join sets the cold paint derives
from (`card-tags:${cardId}`, `team-members:${teamId}`) and the
per-workspace id indexes (`ws-tags:`, `ws-members:`, `ws-teams:` — ids
only). The write-through mirrors exactly what the merge landed (a
guarded row caches the op's value, never the snapshot's older read), a
durable merge deletes what it supersedes, and cold paint hydrates
fill-only from the cache while a snapshot is in flight (the board and
members routes; `src/lib/entity-cache.ts`). Hydration is latched per
scope: once a snapshot has ingested for a board or workspace, hydration
for that scope is a no-op — the store is authoritative and live from
the first ingest, and a late fill would only resurrect rows the
snapshot's rebuild deleted. View-shaped keys remain:
`board:`
(`src/components/board/route/create-board-sync.ts`), `board-chat:`
(`src/components/board/route/create-board-ui.ts`) and `ws-detail:` (`src/routes/index.tsx:132`
and five other routes). #149 extended the write-through to the chat
surfaces' rows themselves — `message:${id}` and `comment:${id}` under
board-scoped index keys (`board-chat-ids:${boardId}`,
`card-comment-ids:${cardId}`; `src/lib/chat-cache.ts`) — so an offline
reload (ADR-0026) paints the whole history a device has seen, the loaded
older pages included, not just the newest window the view-shaped stream
seed happened to hold. The LRU/TTL posture is in place (`src/lib/cache.ts`:
300 entries, 7-day TTL). Follows ADR-0001; board card: #134.
