# L3 — Sync

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-07  
**Describes:** target (Owns, May not, Rules, worked example) + current (Known violations)  
**Review trigger:** the write path or outbox semantics change  
**Purpose:** The L3 contract: the outbox engine, the fold, and the durable source's lifetime.

The write path: the outbox engine plus the fold. Semantics locked by
ADR-6; only payload shapes move to entity keys (ADR-1).

## Owns

- The outbox: instant local apply → guards → server ACK → echo retirement
- Provisional remote ops (relayed by peers, TTL revert, silent drop)
- Follow-ups behind pending creates (#230): an op may await a create's
  temp id — the engine parks it (ordered after the create), hands its
  send the durable id the create resolved (its ACK value or its echo),
  and fails it with the create
- The op's human summary (#121): `describe()` on the spec is evaluated
  ONCE at enqueue — before the local apply, while the view still holds
  the old values — and rides on the PendingOp as `summary`. The
  registries build it (`describeBoardOp` / `describeWorkspaceOp`); the
  engine only records it. A failed op also marks its guard/temp
  entities `reverted` for a short flash window (`engine.reverted(id)`)
  so the surface can highlight where the durable state reappeared. The
  engine records, never renders — toasts and the failures tray are UI.
- The fold (pure): planning and applying event batches to store drafts
- Guard keys: entity-scoped (`card:${id}`, `tag:${id}`), not
  snapshot-scoped
- The durable poll (realtime's silent-death fallback) and the sweep
- The durable source's lifetime (#241): the engine cancels its source
  at owner disposal and at a key recompute — the only two abandonment
  paths there are
- The persisted outbox (#144, ADR-0023): card ops queue durably in
  IndexedDB (user-scoped, 7-day expiry, 500 cap), a transport-level
  send failure parks the op instead of failing it (local apply kept,
  guard held, sweep-exempt), and a Web Lock elects one drainer per
  (user, board) across tabs that re-dispatches held ops in enqueue
  order. The engine contributes the mechanism (`parkOnTransport` on
  the spec, `replay` under a stored id, `resume`); the controller
  (`src/lib/board-outbox/`) owns the policy. Records are deleted on
  the op's ACK (the write is durable then), never replayed under
  another user, and purged on explicit sign-out.
- The retry policy (#145, `src/lib/retry-policy.ts`): every send
  failure is classified before it surfaces. Retryable — a transport
  blip (no catalogue code, the fetch failed), a 5xx, or the catalogue's
  retryable code (`RATE_LIMITED`) — re-sends on an exponential backoff
  (1s, 2s, 4s … capped at 60s, equal jitter), floored at the server's
  own window when a `RATE_LIMITED` raise carried `retry_after_ms` in
  its DETAIL. The op stays in flight the whole time — visibly pending,
  never in the failures tray, no revert. Terminal — every other
  catalogue code (403, validation, conflict …) and any deterministic
  non-catalogue error — fails the op at once, exactly as before. The
  engine only auto-retries a write declared idempotent by the registry
  (`isIdempotentBoardOp`: the creates dedupe through their
  `client_op` unique indexes server-side (ADR-0025), a list delete
  answers "already gone", and the field sets are naturally safe). A
  board delete is the one write still left to the user. The ACK timeout
  stays terminal (the 40s sweep owns a wedged ACK; a re-send while the
  first still hangs would double-send). The drain additionally wakes
  on focus/visibility. Background Sync is deliberately NOT part of the
  drain (5 Dec decision: offline is read-only — the page's own wakes
  are the whole story; no service-worker `sync` handler exists).

## May not

- Know the UI: no components, no routes, no rendering concepts.
- Fetch join rows (that was the old `card-touch` pattern — L1 ships rows
  now).
- Trust a broadcast: relays are display hints; the database echo is the
  only retirement (the existing rule, kept).

## Rules

1. **The four rules of the engine stay**: local apply is
   never blocked; guards hold until echo; ACK is the server call's
   resolution; ops are independent.
2. **Solid 2 discipline stays** (the engine's own hard lessons): reads lag
   writes — retirement decisions read data from before any write; the
   store is written only from reactive effect contexts; async
   continuations request merges through signals; draft setters only.
3. **The fold stays pure** — every ordering edge unit-tested, not
   discovered in production. The wire's identity contract applies to it
   (#243, L1 rule 6): the fold never mutates a previously yielded
   object — a card whose tags, assignees or counters changed lands as a
   NEW card object, untouched ones keep their identities.
4. **Ops are registered, not inlined**: the op registry (one per scope)
   is the vocabulary; a mutation outside it is a bug
   (performance-rules 8).
5. **Kept ops stay kept**: retiring an op kind orphans old clients that
   may still relay it in flight, and history replays it. Do not "clean
   up" op kinds.
6. **Guards are entity keys now**: an in-flight `update-card` guards
   `card:${id}` — incoming events for that entity wait; everything else
   applies. Finer-grained than the old snapshot guard, same semantics. A
   guard names the STORE row the write owns, so a stale snapshot's
   re-ingest cannot revert it (#243): the store's keep check reads the
   same entity keys the engine mints. Creates guard their raw temp id
   (the store never carries a provisional row — the echo's durable row
   ingests through, and the dispatch's identity swap re-keys the
   follow-up's guard); surfaces still snapshot-shaped (the board's own
   row, access, members, chat) keep their raw sentinel keys until their
   surface switch. Tags converted with the members-page switch (#134
   slice 3): a `tag-changed` op guards `tag:${id}`.
   Guards cover rows with a write in flight. Once a write has retired,
   `createNewestCards` (`src/lib/sync/newest-cards.ts`) keeps a card from
   going back: a snapshot row with an older `updated_at` than one already
   seen is replaced by the newer row, wherever the snapshot came from.
7. **A provisional id is never sent (#230)**: an id-addressed op on a
   not-yet-durable row awaits the create's temp id — parked and ordered
   after it, dispatched with the id the create resolved, failed with the
   create if it fails. While the follow-up holds it, the merge swaps the
   provisional row to its durable identity in place (keyed by
   `client_op`, never a second row), so id-addressed affordances and an
   editor open inside the row both survive the swap. The shared chat
   fold (`src/lib/chat-rows.ts`) owns that swap for both chat surfaces.
8. **A source only closes when its engine says so (#241)**: a quiet live
   channel parks a pull forever, and a generator suspended at that park
   cannot run its finally — so abandonment is never implicit. The engine
   cancels at exactly two points: owner disposal and the adopt point
   (the source a key recompute displaced). Sources opt in structurally
   (`cancel?()` on the iterable — `lib/cache.ts`'s `cancellable` /
   `cachedStream` provide it); plain iterables keep their pre-#241
   behavior. The cancel must CASCADE: every generator layer between the
   engine and the router settles its own parked pull (the wrapper's
   waiters, `cachedStream`'s inner cancel, the slices' cancel-raced
   topic pull), ending at the router's synchronous subscriber `return()`
   — a chain that stops one layer short leaks the wire. Shared channels
   are refcounted: EVERY consumer owns its subscription and releases it
   with its owner — engines at the adopt point and disposal, non-engine
   consumers the same way (`cancellable` + an owner-scoped cancel) —
   the wire drops only when the last subscriber does. J9 pins the
   wire-level truth.
9. **A parked op is still in flight (#144)**: a transport-level failure
   (no catalogue code — the server never answered) on a durably-queued
   op parks it: the local apply stays, the guard holds, the ACK sweep
   skips it, and nothing reverts. A catalogue raise is the server
   SAYING no — that fails the op exactly as before; which surface
   owns the message is rule 11's (#267). The queue never retries a
   server rejection. The
   drain owns all re-dispatch of held ops, in enqueue order, one
   drainer per browser (Web Lock). A queued write is superseded only by
   a newer local write that covers everything it writes (`writes`), and
   a relayed op never supersedes a held one. A superseded op never parks —
   the newest intent owns the write.
10. **A retryable failure of an idempotent write backs off, it does
    not fail (#145)**: classification (`src/lib/retry-policy.ts`)
    decides before the failure UX — network blips, 5xx answers and
    `RATE_LIMITED` re-send on the jittered exponential schedule
    (1s → 60s cap, the server's `retry_after_ms` as a floor) while the
    op stays pending; everything else fails at once. Only
    registry-declared idempotent ops auto-retry: an ambiguous failure
    may have landed the write, so a replay must never be able to
    duplicate it. The sweep must not stale
    an op waiting out its backoff, and the backoff timer dies with the
    op (retired, dismissed, superseded) and with its owner. An op
    waiting to retry is the only copy of that intent: only a newer
    local op covering all its writes replaces it, never a relayed one. The same holds while a queued write is being re-sent
    (#257): its answer, a conflict included, must reach the user.
11. **One place per failure (#267)**: a refusal never shows on two
    surfaces — where the user was decides which one owns the message.
    The author's screen owns the FIRST send of a fresh action: the op
    fails (revert + one toast with the reason) and the durable record
    is deleted, so nothing enters the queue — no red chip, no panel
    entry. The queue panel owns a change that already waited (a
    re-send after a park, or a replayed/adopted record): the record
    keeps the refusal's plain reason, and the engine retires the op
    quietly — the revert still runs, but the op never reaches
    `failed()`, so no toast and no tray line. While a change is only
    waiting to send, the queue chip alone says so (#144: no toast).
    Where the app already knows a refusal is certain (deleting a list
    that still has open cards), the control is disabled with the
    reason before the click, and no doomed send is ever dispatched.
    The shared decision lives in `src/lib/refusal-surface.ts` —
    `refusalKeptByQueue` for the record, `retiresQuietly` for the
    engine — and a spec marks its send queued with `requeuedSend`.
    Two behaviors are deliberately unchanged: a session refusal
    (#251) keeps its record waiting for the sign-in round trip, and a
    retryable refusal (#145's rate limit) keeps the engine's backoff
    and its existing record handling. The ACK timeout is never quiet:
    an ambiguous loss is not a refusal, and the tray may offer its
    retry.

## Known violations

_Describes: current. Verified against the code on 2026-12-07._ The
sections above are the **target** contract. This table lists where today's
code breaks it, and the board card that fixes each one. A PR must not add
a row here. A PR that fixes one removes its row.

| Violation | Path | Fixing card |
| --- | --- | --- |
| Payloads are still snapshot-shaped: the engine merges `BoardSnapshot` / `WorkspaceDetail` views, not entity-store entries (ADR-6 allows only the payload to move; it hasn't yet). | `src/lib/sync/engine.ts`, `src/components/board/route/create-board-sync.ts` (`createBoardEngine`) | #134 |

## Worked example — a card move (target: after Phase 1)

`move-card` op: apply to store draft (card entity + position), guard
`card:${id}`, send, ACK, echo retires. Peers get the relayed op as
provisional. The fold applies the durable echo. Nothing here knows a
board page exists.
