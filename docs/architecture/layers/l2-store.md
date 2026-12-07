# L2 — Store

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-07  
**Describes:** target (Owns, May not, Rules, worked example) + current (Known violations)  
**Review trigger:** the L2 boundary or entity-store contract changes  
**Purpose:** The L2 contract: the client's entity store and derivations.

The client's database: one reference per entity, views derived from it.

## Owns

- The normalized entity store: `entities[type][id]` — cards, lists, tags,
  members, teams, boards, join rows (`card_tags`, `card_assignees`),
  counters
- Selectors: memoized reads (`tagById`, `cardsOfBoard`, `membersOf`) — the
  only way views see data
- The IndexedDB cache, re-keyed per entity (ADR-2): the same LRU/TTL
  posture the cache already uses, same "never blocks the open" rules
- Hydration: stale-while-revalidate at the entity level — paint from
  cache, revalidate in the background
- Revision cursors per scope (what the store has applied)

## May not

- Fetch. Network is L1/L4's job; the store receives values, it never
  requests them.
- Touch the DOM or know about components.
- Hold view-shaped blobs (the old `ws-detail:${id}` keys) — that's the
  double-caching this layer exists to remove.

## Rules

1. **One reference.** An entity is written once; every surface reads the
   same entry by id. If two stores can hold the same card, the design is
   wrong.
2. **Writes come from exactly two places**: L1 event decode and L3 merge
   paths. Nothing else writes the store.
3. **Selectors are cheap.** Memoized, keyed by id; a selector that walks
   the whole store per read is a bug.
4. **Join rows are entities.** `card_tags` lives in the store as its own
   entry; a card's chips are derived (card → joins → tags), never embedded
   (embedded name copies are the staleness bug class this layer exists to
   remove).
5. **Cache keys are `type:id`** with an LRU rank and TTL decided in the
   same PR as the entity (performance-rules 11). Stream pages stay
   bounded (chat: 100, comments: 30).
6. **Cache is user-scoped** (the `cacheSetUser` rule: another account's
   entries are unreachable).
7. **Never block user work for cache work** (performance-rules 13).
8. **Ingest never throws.** The snapshot normalizers run inside the
   engine's merge effect, where a throw is uncaught — it halts the whole
   reactive system mid-merge: the view never lands, and nothing reports
   it anywhere a person could act on (#231: a hydration race once fed
   `ingestBoardSnapshot` a boardless snapshot and the throw froze the
   board silently). The boundary tolerates every wire shape — full,
   denied (the `EMPTY_BOARD` placeholder), empty — and for the shapes
   the server never sends (null, a snapshot without its `board` or
   `cards`) it skips the write and reports (`sync_ingest_malformed`): a
   wire or hydration bug is a query away, not a halted page.

## Known violations

_Describes: current. Verified against the code on 2026-12-07._ The
sections above are the **target** contract. This table lists where today's
code breaks it, and the board card that fixes each one. A PR must not add
a row here. A PR that fixes one removes its row.

| Violation | Path | Fixing card |
| --- | --- | --- |
| View-shaped cache keys remain ("May not: hold view-shaped blobs"; rule 5): `board:`, `board-chat:`, `ws-detail:` and the list pages (`boards`, `inbox`, `card-comments:`, `card-timeline:`). Entity rows also cache per entity (ADR-2, #135, `src/lib/entity-cache.ts`; chat and comment rows in `src/lib/chat-cache.ts`). Counters deliberately do not cache (see the store's `counters` field). | `src/components/board/route/create-board-sync.ts`, `src/components/board/chat/messages.ts`, `src/components/dashboard/dashboard-sync.ts`, `src/lib/workspaces/rt-detail.ts` | #134 |
| Some lookups still read snapshot slices instead of selectors: the card drawer's board-wide reads (the `#` autocomplete, card numbers and cross-board references in markdown). | `src/components/board/CardDrawer.tsx` | #134 |

## Worked example — the tag rename (target: after Phase 1)

L1 delivers the event → store writes `tags[id].name = 'new'` → every
selector reading that tag re-evaluates → every chip, feed row, and timeline
line re-renders in the same frame. No re-slice memos, rebuild keys, or
length-keyed hacks — the selector read IS the tracked dependency; a view
that needs a rebuild memo to stay current is reading a snapshot copy
somewhere. Find and fix the copy, don't add the hack.
