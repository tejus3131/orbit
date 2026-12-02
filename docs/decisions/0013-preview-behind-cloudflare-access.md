# ADR-0013: Preview is private — Cloudflare Access

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** done (not verifiable from the repo — see Verification)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

_Not recorded in the original ADR._

## Decision

The preview worker gets a custom domain on the Orbit zone; Cloudflare
Access (free ≤50 users) gates it with an email allowlist. Preview Supabase:
invite-only signups, redirect URLs pinned to the preview domain. Preview
MCP tokens live in the preview DB only.

## Consequences

No auth code ships for preview gating (the middleware stays clean). Prod
keys never appear in preview env. The repo going public leaks nothing —
anon keys are public by design; RLS is the gate.

## Verification

The Access policy, the custom domain and the preview project's signup
settings are dashboard configuration. The repo shows only the side
effects: `wrangler.jsonc` keeps custom domains out of `routes` so deploys
don't overwrite them (comment at line 13), and `docs/runbooks/ci-cd.md` documents
the Access-gated preview domain and the `CF_ACCESS_CLIENT_*` service-token
secrets. ADR-0019 relies on this gate for the developer playground.
