# ADR-0010: Escape hatch — Durable Objects hub at the connection ceiling

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process); the realtime-v2 RFC that buys the headroom instead is accepted — its decisions are ADR-0030 · **Implementation:** not started (deliberately deferred)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-07

## Context

Supabase free = 200 concurrent Realtime connections; each `live()` producer
holds its own server-side socket (~7 per viewer) ⇒ a ~25–30
concurrent-viewer ceiling today. Phase 4 (consolidation) lifts this to
~100+.

## Decision

When quotas bite: a Durable Object per workspace becomes the fan-out hub
(DOs with SQLite backends run on the free plan: 100K req/day, 13K
GB-s/day). The DO subscribes to Postgres once and fans typed events to
connected browsers. This is an **L1-only swap** — the layering exists so
this is possible.

## Consequences

Do not build it now. Build it when the preview environment's connection
counters say so.

## Verification

State on 2026-12-01: **not started**, as decided. There is no Durable
Object binding in `wrangler.jsonc`.

The "~7 per viewer" figure in the context is from 2026-11-26 and described
the v1 server `live()` producers, which held their own server-side
sockets. Since #296 there are none: a viewer holds exactly one browser
WebSocket (`browserClient()`), multiplexing the v2 board, workspace and
personal topics and the presence and relay channels (see
`docs/architecture/overview.md`). The ceiling this ADR guards is therefore
roughly one connection per viewer (the RFC's headroom); the escape hatch
stays deferred until the counters say otherwise. Board card: #133.
