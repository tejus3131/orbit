# ADR-0008: Observability = PostHog free + Workers Logs + perf counters

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** done (verified 2026-12-01)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

Passion project, $0 budget. Needs: product analytics, feature flags,
experiments, session replay, error tracking, MCP usage profiling.

## Decision

PostHog Cloud free tier (1M events/mo, 1M flag requests, 5K replays, 100K
exceptions — hard-capped, no surprise bills). Server logs: Workers
observability (already enabled). Perf marks (`perf.ts`) gain a sink that
batches p50/p95 into PostHog counters. Every MCP `tools/call` emits an
event (tool, op, workspace, latency, ok). Replays sampled at 10%.

## Consequences

Experiments run on the redesign via flags. Keep events lean (the 1M/mo
evaporates on verbosity). Axiom Personal (500GB/mo) is the escape hatch if
log retention beyond Workers' 3 days is ever needed.

## Verification

State on 2026-12-01: **done** for everything the repo can show.

- One posthog-js instance with the privacy posture: `src/lib/telemetry.ts`.
- Perf marks feed a minute-bucketed sink: `setPerfSink` in
  `src/lib/perf.ts`, registered from `src/lib/telemetry.ts`.
- MCP `tools/call` capture: `captureToolCall` in
  `supabase/functions/mcp/telemetry.ts`, called from the `tools/call`
  branch of the HTTP entry (`supabase/functions/mcp/http.ts`).
- Replay sampling (10%) and the free-tier caps live in the PostHog
  project's settings, not in the repo, so they can't be checked from code.
