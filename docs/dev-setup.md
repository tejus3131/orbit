# Local development setup

**Type:** Runbook  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejugupta.dev>  
**Created:** 2026-11-26  
**Last reviewed:** 2026-11-29  
**Review trigger:** setup steps, stack, or credential flow change  
**Purpose:** Everything a new machine needs to run Orbit locally.

Everything a new machine needs to run Orbit locally and connect to
the preview environment's MCP server.

## Prerequisites

- Node 24+, pnpm (`corepack enable`), Docker (for the Supabase stack)
- Supabase CLI 3.4.0 (`brew install supabase/tap/supabase` — keep the
  version in lockstep with CI, see `docs/ci-cd.md`)
- Wrangler (`npx wrangler` — no global install needed)

## Run the app locally

```bash
pnpm install
supabase start        # Postgres + auth + realtime on :54321
pnpm dev:node         # SSR in Node (:3000) — workerd can't reach the
                      # local realtime socket (see vite.config.ts)
```

`supabase db reset` rebuilds local schema from migrations — the only
way local schema ever changes.

## Preview MCP (workspace `.mcp.json`)

The committed `.mcp.json` connects VS Code's Copilot to the preview
MCP server. The endpoint is open at the edge — Orbit's own auth is
the gate: the first connection opens a browser for Orbit's OAuth
consent, and the minted PAT authenticates the MCP session.

## Local MCP

```bash
supabase functions serve mcp   # MCP on :54321/functions/v1/mcp
```

Point an MCP client at `http://127.0.0.1:54321/functions/v1/mcp` with
a PAT minted from the local stack.
