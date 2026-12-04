# ADR-0027: Smart Placement — the Worker runs near the database

**Status:** Accepted · **Date:** 2026-12-05 · **Implementation:** config landed; effect measured after the next deploys (card #128)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-05

## Context

A Worker runs, by default, in the data center closest to each request.
Orbit's Worker talks to exactly one heavyweight upstream — the Supabase
project — and talks to it several times per request: a snapshot read
(`getWorkspaceSnapshot`) makes 12 round trips, and most server functions
make 1–3 (the Server-Timing table in
[`target.md`](../architecture/target.md)). Every round trip pays the
user↔database distance; the measured shape is round-trip-count ×
distance, exactly what Smart Placement exists to cut. Smart Placement
analyzes a Worker's request durations across locations and forwards the
fetch handler's execution to a candidate location when that is
significantly faster than running near the request. It is available on
all Workers plans, including the free plan this app runs on, and it is
per-Worker config, not a dashboard-only toggle.

Two facts make "closest to the user" the wrong default here. The user
base is small and scattered, so edge-locality buys little per request;
and the measurement surface already exists — the nightly perf journey
(W6, #125) records per-server-function `Server-Timing` per deploy — so
the decision can be held to numbers instead of adjectives
([`performance-rules.md`](../standards/performance-rules.md)).

## Decision

1. **`"placement": { "mode": "smart" }` goes at the top level of
   `wrangler.jsonc`.** The top level IS production (worker `orbit`,
   [`ci-cd.md`](../runbooks/ci-cd.md) → Wrangler environments), and the
   key is inherited by `env.preview` at the build-time flattening —
   verified in the generated `dist/server/wrangler.json` of both
   environments (`orbit` and `orbit-preview`). No per-environment
   override: each worker places near its own project's Supabase region.
2. **Assets-first routing stays exactly as it is.** The config sets no
   `run_worker_first`, so static assets (`dist/client` — hashed bundles,
   `sw.js`, images) keep serving from the data center nearest the
   request; only requests that actually execute the Worker (SSR pages,
   server functions, API routes) can be forwarded to the placed
   location. Cloudflare documents this assets-first + Smart Placement
   combination as the supported one. **`run_worker_first` must not be
   adopted while Smart Placement is on:** with worker-first routing
   every asset request travels to the placed data center first, and
   placement cannot model the edge-first vs placed split because the
   whole Worker script is placed as a single unit (Cloudflare's own
   caveat). If worker-first routing is ever needed for specific routes,
   that trade-off comes back as a card with its own ADR amendment.
3. **The gate is measurement, not faith.** The before/after procedure —
   what to compare, over how many nights, the keep/revert rule — lives
   in [`target.md`](../architecture/target.md) →
   [Smart Placement before/after](../architecture/target.md#smart-placement-beforeafter):
   keep only if p95 server-function time improves and public pages'
   TTFB does not regress, judged over ≥ 7 nights after the deploy.
   Reverting is deleting the `placement` block; the next deploy returns
   both workers to default (request-local) placement.

## Consequences (good, bad, and what this rules out)

- **Good:** the multi-round-trip server functions stop paying the
  user↔database distance on every round trip — snapshot reads are the
  intended winners, and cold `page_open` marks should follow.
- **Good:** static assets keep edge delivery; placement never touches
  asset-first serving.
- **Bad:** a worker-served response's first byte may gain a hop — the
  request travels to the placed data center before the response starts.
  Public pages (landing, sign-in) are where this shows, and the TTFB
  half of the gate exists for exactly this.
- **Bad:** placement needs multi-location traffic and up to ~15 minutes
  of analysis after each deploy; a low-traffic worker can sit in
  `INSUFFICIENT_INVOCATIONS` indefinitely. The gate only counts nights
  after placement is actually routing.
- **Neutral:** the `cf-placement` response header is the cheap way to
  see where a request ran, but it is documented as removable before
  Smart Placement exits beta — the gate leans on our own Server-Timing
  numbers, not on Cloudflare's telemetry.
- **Ruled out:** explicit placement hints (`region`/`host`/`hostname`)
  for now — they hard-code a location that a Supabase project migration
  would silently invalidate, while smart placement re-analyzes
  continuously; and splitting edge/backend into two Workers joined by
  service bindings — overkill at this traffic and it duplicates the
  middleware the SolidStart handler already owns.

## Verification (how we'll know it's implemented)

- Config: `wrangler.jsonc` carries the block; both flattened configs
  carry it — `dist/server/wrangler.json` after `pnpm build` and after
  `CLOUDFLARE_ENV=preview pnpm build` shows
  `"placement": { "mode": "smart" }` with names `orbit` /
  `orbit-preview` respectively.
- Effect (post-deploy, maintainer): the Workers API
  `GET /accounts/{account_id}/workers/services/{worker_name}` reports
  the placement status (`SUCCESS` = placed; `INSUFFICIENT_INVOCATIONS`
  = not enough multi-location traffic yet), and worker-served responses
  carry a `cf-placement` header (`remote-XXX` = routed by placement,
  `local-XXX` = ran near the request).
- Gate: the ≥ 7-night before/after comparison in `target.md` decides
  whether the config stays; a miss reverts by deleting the block.
