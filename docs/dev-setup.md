# Local development setup

**Type:** Runbook  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejugupta.dev>  
**Created:** 2026-11-26  
**Last reviewed:** 2026-12-01  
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

## Seeded accounts

`supabase db reset` also loads `supabase/seed.sql`: deterministic
fixtures for local work and CI (the pgTAP suites depend on them). The
deploy workflows never apply it — `supabase db push` ships migrations
only.

Sign in with the magic link: enter the email on the login page, then
open the link from Mailpit (http://127.0.0.1:54324). No passwords exist.

| Email                   | Name          | User id (`5eed0000-0000-4000-8000-…`) | Role                                                                             |
| ----------------------- | ------------- | ------------------------------------- | -------------------------------------------------------------------------------- |
| `owner@example.test`    | Olivia Owner  | `…000000000001`                       | Owner of Seed Alpha                                                              |
| `admin@example.test`    | Adam Admin    | `…000000000002`                       | Admin of Seed Alpha; Platform team member                                        |
| `member@example.test`   | Mia Member    | `…000000000003`                       | Member of Seed Alpha **and** Seed Beta; Platform team admin; owns the MCP tokens |
| `viewer@example.test`   | Vic Viewer    | `…000000000004`                       | Member of Seed Alpha with view-only board grants                                 |
| `outsider@example.test` | Otto Outsider | `…000000000005`                       | No workspace — the RLS "outsider"                                                |
| `beta@example.test`     | Bea Beta      | `…000000000006`                       | Owner of Seed Beta                                                               |

Boards in **Seed Alpha** (`seed-alpha`): _Roadmap_ (200 cards, Mia
edit / Vic view, board chat, tags, assignees), _Platform_ (granted to
the Platform team), _Private_ (explicit grant: Mia only),
_Announcements_ (view-only for Mia and Vic). **Seed Beta**
(`seed-beta`) has one board, _Beta board_, where Mia has edit.

Local MCP tokens (all Mia's; the plaintexts work only against a
db-reset local stack, where their hashes exist):

| Bearer                         | Shape                                                 |
| ------------------------------ | ----------------------------------------------------- |
| `orb_seed_legacy_local_only`   | legacy, unscoped — every op in every workspace        |
| `orb_seed_ws_alpha_local_only` | per-workspace: Seed Alpha ops + an account `*` bucket |
| `orb_seed_account_local_only`  | account-only: just the `*` bucket                     |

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
