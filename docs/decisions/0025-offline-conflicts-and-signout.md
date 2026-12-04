# ADR-0025: Offline conflicts and sign-out — expected guards, replay safety, offline cache

**Status:** Accepted · **Date:** 2026-12-04 · **Implementation:** card #257 (server side)

**Type:** Decision · **Owner:** Tejus Gupta <hello@tejusgupta.dev> · **Describes:** target (decision); amends ADR-0022 point 2 · **Last verified:** 2026-12-04

## Context

ADR-0022 accepted the offline model: per action, work is queued,
local-only, or disabled; conflicts were settled as
last-writer-wins-by-field. That rule is silent about the most common
offline failure: two people edit the same card between syncs. The
persisted outbox (ADR-0023) made replays safe for card creates
(#144); the rest of the write surface still answered a replayed
create with a bare unique violation, and a replayed delete of a row a
teammate had already removed wedged the queue with NOT_FOUND. Card
#257 locks the server side of those semantics.

## Decision

1. **A queued change never silently overrides a teammate's (amends
   ADR-0022 point 2).** Move and update of a card accept an optional
   `expected` — the value the user saw when they made the edit. The
   op compares the row's current value against BOTH `expected` and
   the new value under the row lock: when it differs from both, the
   teammate's change stays and the caller is refused with `CONFLICT`
   and a plain human message, and the client asks the user. A caller
   who saw the current value, or a teammate who already wrote the new
   value, proceeds as before. Different fields merge (an `expected`
   value is only compared for a field the call changes), and without
   `expected` the ops are byte-for-byte what they were — agents and
   online edits never send it.
2. **Offline sign-out signs out at once.** Signing out while offline
   takes effect immediately on the device; the user is warned about
   unsent changes before the local queue is discarded; the server
   session is ended on the next reconnect.
3. **Offline data is downloaded in advance and kept 30 days.** All
   workspaces' screens plus the 20 most recent boards per visible
   board list are cached ahead of use and retained for 30 days, so a
   returning offline user lands on fresh-enough data.

Replayed creates under the same `client_op` produce exactly one row
and answer with it — card comments, board chat messages, lists and
boards join cards (ADR-0023's pattern). Deleting a card (resolve) or
a list that is already gone succeeds and reports already-gone, but
only through an anchor the caller is still authorized to see;
callers without edit access keep the identical NOT_FOUND, so
existence never leaks.

## Consequences (good, and what this rules out)

Good: the queue drains without wedging on replays; no silent
data loss between teammates; the web and MCP paths stay one write
path (ADR-5) — the guards live in the per-op functions.

Bad: a conflicting queued edit needs a user decision, so the client
must carry the ask. Ruled out: last-writer-wins-by-field for
conflicting values (superseded for compared fields), automatic
retries of refused ops, and any already-gone answer that reveals
existence to an unauthorised caller.

## Verification (how we'll know it's implemented: test, metric, query)

- `supabase/tests/27_offline_conflicts.test.sql` pins the contract:
  expected matches/stale/target cases for move and update, the
  atomic refusal of a multi-field update with one conflicting
  field, replayed creates answering with the existing row
  (comment/message/list/board), the partial unique indexes, and the
  already-gone vs NOT_FOUND split by access.
- `src/lib/boards/cards.ts` carries the server signatures
  (`moveCard(..., expected?)`, `updateCard(..., clientOp,
expected?)`); the CONFLICT code reaches the client through the
  error catalogue (0097 shape, unchanged).
