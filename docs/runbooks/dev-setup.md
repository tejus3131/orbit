# Local development setup

**Type:** Runbook  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-08  
**Describes:** current  
**Review trigger:** setup steps, stack, or credential flow change  
**Purpose:** Everything a new machine needs to run Orbit locally.

Everything a new machine needs to run Orbit locally and connect to
the preview environment's MCP server.

## Prerequisites

- Node 24+, pnpm (`corepack enable`), Docker (for the Supabase stack)
- Supabase CLI 3.4.0 (`brew install supabase/tap/supabase` — keep the
  version in lockstep with CI, see `docs/runbooks/ci-cd.md`)
- Wrangler (`npx wrangler` — no global install needed)

## Run the app locally

```bash
pnpm install          # dependencies + the pre-commit hooks
pnpm local            # stack + database + app on http://localhost:3000
```

`pnpm local` (`scripts/local.mjs`) runs whatever branch is checked out:

- starts the Supabase stack if it is not running;
- applies new migrations and keeps your local data, or rebuilds from
  migrations and seed when the database came from another branch
  (`pnpm local --reset` forces that, for example after the seed or an
  unmerged migration changed);
- starts the app with live reload, using the stack's own settings, so no
  `.env` is needed and one that points elsewhere is overridden. Email and
  push are off: sign-in mail lands in Mailpit.

One stack serves one branch at a time. The agent function is served from
the checkout that started the stack; after changing it, see
[Local MCP](#local-mcp).

The app runs as `pnpm dev:node` does. It sets `DEV_EDGE=0`, which
drops the Cloudflare Vite plugin so the SSR runs in Node. Plain
`pnpm dev` runs the SSR in workerd (miniflare), which blocks outbound
websockets to loopback addresses — so it can't reach the local Supabase
Realtime socket. Use `pnpm dev` only to check Workers-runtime behaviour
against a non-local Supabase. Both serve on :3000 (`vite.config.ts`).

`supabase db reset` rebuilds local schema from migrations — the only
way local schema ever changes.

The stack enables passkey sign-ins (`[auth.passkey]` in
`supabase/config.toml`): passkey sign-in is the product's default for
returning users, and the J0 journey exercises the real ceremony
against a Chromium virtual authenticator.

## Commands

This table is the reference for the repo's commands; other docs link
here instead of repeating it. Every script is in `package.json`.

| Command                        | What it does                                                                                                                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm local`                   | Stack, database for this branch, and the app on :3000. The local default.                                                                                                                             |
| `pnpm dev:node`                | Dev server only, SSR in Node (:3000). Reads your `.env`.                                                                                                                                              |
| `pnpm dev`                     | Dev server, SSR in workerd (:3000). Can't reach local Realtime; see above.                                                                                                                            |
| `pnpm dev:stack`               | `supabase start`                                                                                                                                                                                      |
| `pnpm dev:reset`               | `supabase db reset` (migrations + seed)                                                                                                                                                               |
| `pnpm db:types`                | `supabase gen types typescript --local` → `src/types/database.generated.ts` (needs the stack; regenerate after every schema change and commit the file)                                               |
| `pnpm db:types:check`          | `pnpm db:types` + fail on drift (`scripts/check-db-types.mjs`) — the gate CI's `server` job runs after `db reset` (#155)                                                                              |
| `pnpm build`                   | Production build: the Worker + assets, `dist/server/wrangler.json`, then the service worker (`scripts/emit-sw.mjs`)                                                                                   |
| `pnpm test`                    | Vitest, watch mode, both projects                                                                                                                                                                     |
| `pnpm test:unit`               | Vitest `client` project (jsdom)                                                                                                                                                                       |
| `pnpm test:server`             | Vitest `server` project (needs the local stack)                                                                                                                                                       |
| `pnpm test:db`                 | pgTAP suites in `supabase/tests/` (needs the stack, after `db reset`)                                                                                                                                 |
| `pnpm test:e2e`                | Playwright journeys in `e2e/` (needs the stack after `db reset`; builds and serves the app on :3000, or reuses a server already there). How to write one: [`guides/testing.md`](../guides/testing.md) |
| `pnpm test:e2e:smoke`          | The `@smoke` journeys only (sign-in, board CRUD, first workspace)                                                                                                                                     |
| `pnpm test:e2e:browsers`       | Install the Chromium headless shell Playwright needs (once per Playwright version)                                                                                                                    |
| `pnpm check:functions`         | `deno check` + `deno lint` on the MCP edge function (needs deno; `no-import-prefix` excluded — URL imports are the edge-function dependency pattern)                                                  |
| `pnpm typecheck`               | `tsc --noEmit`                                                                                                                                                                                        |
| `pnpm lint`                    | oxlint on `src` + `scripts/` (Solid 2 rules, layer import rules, `no-console`) — 0 errors required                                                                                                    |
| `pnpm format`                  | Prettier, write                                                                                                                                                                                       |
| `pnpm format:check`            | Prettier, check (CI's `format` job)                                                                                                                                                                   |
| `pnpm knip`                    | Unused files and dependencies (CI's `knip` job)                                                                                                                                                       |
| `pnpm docs:check`              | Docs metadata, relative links + anchors, cited repo paths (CI's `docs` job)                                                                                                                           |
| `pnpm docs:stale`              | The docs staleness report (the weekly `docs-staleness` workflow)                                                                                                                                      |
| `pnpm preflight`               | format:check + docs:check + lint + typecheck + knip + test:unit + build — CI's always-on, `docs` and `client` jobs, no Docker                                                                         |
| `pnpm preflight:full`          | preflight + test:server + test:db + check:functions + test:e2e — the whole CI gate (needs the stack, deno and the Playwright browser)                                                                 |
| `supabase functions serve mcp` | The MCP edge function locally (see [Local MCP](#local-mcp))                                                                                                                                           |

Run `pnpm preflight` before every commit, and `pnpm preflight:full`
when you touched server/DB code or `supabase/functions/`. Which CI job
each one mirrors is in [`ci-cd.md` → W1](./ci-cd.md#w1--quality-pull_request-merge_group--preview-main).

## Generated DB types

`src/types/database.generated.ts` is **generated, never hand-edited**
(card #155). After any migration — new table, column, or RPC — run:

```bash
pnpm dev:stack && pnpm dev:reset && pnpm db:types
```

and commit the regenerated file with the schema change. Use the pinned
CLI version (3.4.0, the same one CI installs): a different CLI can emit
a different file and the drift check fails spuriously. CI's `server`
job regenerates after `db reset` and fails the PR on any diff
(`pnpm db:types:check`), so a schema change without regenerated types
cannot merge.

## Demo workspace

`supabase db reset` also loads `supabase/seed_demo.sql`: **Lumen
Studio**, with teams, five boards, cards, comments, chat and
notifications. Sign in as `demo@example.test` (Dana, the owner);
`marco@`, `lena@`, `priya@` and `kenji@example.test` are teammates. No
test depends on it, and a schema change must keep it loading.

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
