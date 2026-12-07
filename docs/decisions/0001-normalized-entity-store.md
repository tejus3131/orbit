# ADR-0001: Normalized entity store as client truth

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** partial

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-07

## Context

The unit of sync was the snapshot (`BoardSnapshot`), and the cache held
view blobs (`ws-detail:${id}`). A tag rename — one row — forced a full
re-snapshot per viewer per board, a 500ms-debounced window re-fetch on the
tag page, a 10s-poll on timelines, and a memo hack to force `<For>`
rebuilds. Surfaces updated on different clocks because each re-derived
"what changed" from raw table events and re-fetched its own copy.

## Decision

One Solid store holds entities by `type:id` — `tags[id]`, `cards[id]`,
`members[id]`, join rows as their own entries. Views derive from selectors
(`tagById(id)`); a component reading a selector re-renders the instant the
store entry changes. The sync engine's `view()` becomes a projection over
the store.

## Consequences

A rename is one store write; every chip, feed, and timeline updates in the
same frame with zero network. The merge paths in `sync.ts`/`board-fold.ts`
move from snapshot-shapes to entity keys — a real rewrite of their
internals (semantics unchanged). Selectors must stay cheap (memoized); the
store is written only from L3 merge paths and L1 event decode.

## Verification

Done when every entity a view renders (cards, lists, members, boards, join
rows, counters) lives in the store and no view reads a snapshot slice.

State on 2026-12-07: **partial.** `src/lib/entity-store.ts` holds every
entity the views resolve by id (tags, cards, lists, boards, counters and
the workspace roster with its join rows; #134, merged). Not yet true: the
sync engine still merges page-shaped snapshots (`BoardSnapshot`,
`WorkspaceDetail`) rather than projecting over the store, and the card
drawer's board-wide lookups still read snapshot slices. Board card: #134.
