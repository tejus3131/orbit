# ADR-0002: Per-entity cache keys

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** partial

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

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

State on 2026-12-01: **partial.** Tags write through as `tag:${id}`
(`src/lib/entity-store.ts`). View-shaped keys remain: `board:`
(`src/components/board/route/create-board-sync.ts`), `board-chat:`
(`src/components/board/route/create-board-ui.ts`) and `ws-detail:` (`src/routes/index.tsx:132`
and five other routes). The LRU/TTL posture is in place (`src/lib/cache.ts`:
300 entries, 7-day TTL). Follows ADR-0001; board card: #134.
