# ADR-0026: Offline is read only — the queue keeps only what was already being sent

**Status:** Accepted · **Date:** 2026-12-04 · **Implementation:** this change

**Type:** Decision · **Owner:** Tejus Gupta <hello@tejusgupta.dev> · **Describes:** current; supersedes ADR-0022's "queued" offline class for actions started offline · **Last verified:** 2026-12-04

## Context

ADR-0022 let most writes be started offline and queued, and #144, #256,
#257 and #258 built that: a durable queue, one drainer, conflict guards
and a panel to review and cancel. Using it showed the cost of the cases
between those pieces. A change that depends on another unsent change
(a comment, a move or a card inside something that does not exist on
the server yet) can fail, be ignored or be lost, and cancelling one
change leaves the person to work out what else it took with it. The
maintainer judged that offline writing has too many edge cases for what
it gives, and that "offline means you can read" is a rule people can
rely on.

## Decision

1. **Offline, nothing new can be started.** Everything saved on the
   device stays readable. Adding, editing, moving, resolving, deleting,
   commenting, chatting, and creating or deleting boards are
   unavailable, and each place says why before the person starts.
2. **"Offline" is the combined verdict's hard `offline` state**
   (`useOffline`). A weak connection (`degraded`) keeps editing on.
3. **A change already being sent is never thrown away.** If the
   connection drops while a write is in flight, or it is made on a weak
   connection and cannot be delivered, it stays in the durable queue
   and is sent on reconnect. The queue, its drainer, the conflict
   guards (ADR-0025) and the panel with cancel stay for these.
4. **A comment, chat message or description typed before the drop is
   kept** and is there when the connection returns. A half-typed
   quick-add card or list name is not.

ADR-0025's other decisions (conflicts, sign-out, predownload) stand.

## Consequences (good, and what this rules out)

Good: no chains of unsent changes that depend on each other, so the
cases above cannot be reached by working offline. The rule fits in one
sentence.

Bad: no work gets done without a connection. A write that starts in the
few seconds before the app knows it is offline still queues, so the
queue and its edge cases do not disappear entirely.

Ruled out: offline authoring. Bringing it back needs a new decision
that covers dependent unsent changes end to end.
