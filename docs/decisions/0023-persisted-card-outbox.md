# ADR-0023: The persisted card outbox — durable queue, one drainer, idempotent creates

**Status:** Accepted · **Date:** 2026-12-04 · **Amends:** [ADR-0006](0006-outbox-semantics-unchanged.md), [ADR-0022](0022-offline-model.md) · **Implementation:** card #144 (card ops slice)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current (card ops) / target (remaining kinds) · **Last verified:** 2026-12-04

## Context

ADR-0022 settled the offline model but left the mechanism open. The
engine's outbox is in-memory: a reload, tab close or crash loses every
queued edit, and a retried create (the ACK was lost) can double-write.
Card #144 ships the first slice — board CARD ops (create, update, move,
resolve) — with the remaining kinds (list, board, comment, chat,
workspace) tracked on the card as follow-up work.

## Decision

1. **The queue is durable and user-scoped.** Every card op is written to
   IndexedDB (`orbit-outbox`, `src/lib/outbox-store.ts`) BEFORE
   dispatch, under the engine op's id: kind, payload, `enqueued_at`,
   `attempts`. The record never crosses users, is kept when a session
   merely expires, and is purged on explicit sign-out (ADR-0022 point
   6). Records expire after 7 days; the queue caps at 500 with a
   warning signal at 400; a refused enqueue keeps the pre-#144
   fail-and-revert semantics instead of parking an unpersistable edit.
2. **Ops stay closures-free on disk.** Only the serialisable payload is
   stored — the same shape the realtime relay carries — and apply/send/
   echo are REBUILT through the op registry when a record replays, the
   same contract relayed ops already satisfy.
3. **A transport failure parks instead of failing.** The engine gains
   `parkOnTransport` on the spec: a send failure with no catalogue code
   (the server never answered — the connectivity verdict (#147) or the
   fetch error says transport) parks the op — local apply kept, guard
   held, ACK sweep exempt, nothing reverted. A catalogue raise fails
   the op exactly as before: surfaced in the failures tray (#121),
   never retried by the queue (ADR-0022 point 2). A superseded op never
   parks. Parked ops re-arm the drain on a 10s cadence so a flaky hop
   cannot wedge the queue between connectivity verdicts.
4. **One drainer per browser.** A Web Lock
   (`orbit-outbox:<user>:<board>`) elects a single drain pass across
   tabs; the lock dies with its tab, so a crashed drainer hands the
   queue to the next requester. The pass walks records in enqueue
   order, dispatching one op at a time (`engine.resume`) and awaiting
   its settle. Moves need no rebase code: the planner's fractional
   positions are neighbour-relative, so the stored position lands
   against the current neighbours by construction (ADR-0022 point 2).
5. **The ACK deletes the record.** The write is durable at the ACK, so
   the record is deleted (durably, before the drain's lock releases)
   the moment the ACK lands — the echo only retires the op in the view.
   A record left by an op that leaves the engine's list (dismissed,
   superseded) is reconciled away. The kill-mid-request case closes the
   loop: the re-sent create carries the same `client_op`, and the
   server's idempotent create answers with the existing row.
6. **Idempotent card creates, server-side.** A partial unique index on
   `cards.client_op` and an early return in `mcp_create_card` when the
   same user re-sends a `client_op`: the existing card id comes back, no
   second row, no second `created` event. A concurrent double-send
   collapses through the index (`ON CONFLICT DO NOTHING` + re-read).
   Existing duplicate stamps are cleared, not deleted: the earliest card
   keeps the stamp and later ones stay as ordinary cards, because they may
   have been edited or commented on since.
7. **A provisional edit parks behind its create.** An update on a
   provisional row carries `awaitsCard` (the create's temp id): it
   parks behind the create instead of superseding it, so an offline
   create+edit queue drains in order and both writes land. The create's
   spec resolves its temp id from the ACK's `card_id` (and the echo, by
   `client_op`), reusing #230's machinery; the update's send resolves
   the durable row by `client_op` server-side.
8. **Boot replays against the loaded board.** Rehydration waits for
   the first durable snapshot, re-enters each record under its stored
   id (re-applied optimistically, visibly pending — the "Syncing"
   badge), and hands them to the drain. A create's re-apply is skipped
   when its temp row is already present; every other kind's apply is an
   idempotent set.
9. **A queued write is only replaced by a write that covers it.** Each
   card op declares what it writes (`writes`: the create, the place, the
   resolved flag, or the named fields). A newer local op supersedes it
   only when it writes all of the same things; a relayed op never
   supersedes one that is held. Otherwise a rename followed by a drag
   would drop the rename and its record.

ADR-0006's engine semantics change only where ADR-0022 demanded
durability: holding a parked op, and point 9's narrower supersede rule
for card ops.

## Consequences (good, bad, and what this rules out)

- **Good:** offline card edits survive reload, tab close and crash;
  multiple tabs cannot double-send; a retried create is exactly-once
  server-side.
- **Good:** the parked-op rule makes "offline" observable without new
  UI — the pending badge and failures tray already cover both states.
- **Bad:** IndexedDB writes add an async hop per edit (fire-and-forget;
  a failure degrades to the in-memory outbox, never a broken edit).
- **Bad:** a queued op on a card deleted elsewhere still surfaces a
  failure when it sends — by design (ADR-0022 point 2), the queue does
  not retry it.
- **Ruled out:** persisting non-card kinds in this slice (list, board,
  comment, chat, workspace — follow-up cards), server-side idempotency
  beyond card creates, and any conflict-merge UI.

## Verification (how we will know it's implemented)

- Unit: `src/lib/board-outbox.test.tsx` (park → reload → rehydrate →
  ordered drain; two tabs one send; rejection surfaced not retried;
  scoping/TTL/purge), `src/lib/sync.test.tsx` (#144 engine hooks).
- DB: `supabase/tests/19_card_create_idempotency.test.sql` (replayed
  `client_op` → one row, one `created` event, same id twice; the
  partial unique index holds; a foreign user's stamp is not claimable).
- E2E: `e2e/o1-persistent-outbox.spec.ts` — offline edits survive a
  reload against the local stack.
