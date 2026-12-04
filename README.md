# Orbit

[![Licence: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licence-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/tejus3131/orbit/badge)](https://scorecard.dev/viewer/?uri=github.com/tejus3131/orbit)
[![Release](https://img.shields.io/github/v/release/tejus3131/orbit)](https://github.com/tejus3131/orbit/releases)

Orbit is a team workspace: kanban boards, cards, realtime chat, and an
MCP server that lets AI agents work _as team members_ — every agent action
runs under the acting user's permissions and lands in the same timelines
and notifications a human's would.

Built on **SolidStart 2 + Supabase** (Postgres, RLS, Realtime), deployed
to **Cloudflare Workers**.

## What's in the box

- **Boards → lists → cards** with drag-and-drop, tags, assignees,
  priorities, and per-card timelines
- **Realtime everything** — an outbox sync engine applies your edits
  instantly, relays them to peers as provisional predictions, and
  reconciles against the database echo. No spinners on mutations.
- **Board chat + card comments** with markdown, @mentions (people, teams,
  cards, boards, tags), and edit/delete with tombstones
- **The MCP server** — connect Claude, Cursor, VS Code, or any MCP
  client: OAuth-capable clients sign in through Orbit's consent page,
  where you pick the workspaces and permissions the agent gets; a
  manually minted personal access token works for the rest. Agents get a
  permission-scoped subset of the same operations the web app has
- **Cached reads** — boards (cards, card details, chat) and the
  workspace pages (members, teams, tags, search) paint from an IndexedDB
  cache on re-open while the network revalidates; other pages, including
  the dashboard's board list, still load from the network

## Project docs

- [`docs/architecture/overview.md`](docs/architecture/overview.md) — **the locked
  architecture**: layers, decisions, the canonical test, and the phases.
  Read this before contributing anything structural.
- [`docs/decisions/README.md`](docs/decisions/README.md) — the decision records (why each choice,
  what it costs, what it rules out).
- [`docs/architecture/layers/`](docs/architecture/layers/) — the per-layer contracts (L0 database →
  L5 views): what each layer owns and may not do.
- [`docs/standards/design-system.md`](docs/standards/design-system.md) — the frozen design
  tokens (ADR-16): color, type, spacing, motion. UI changes read these
  values, never hardcode them; the sourced research
  ([`docs/research/`](docs/research/)) and the adopt/adapt/skip filter
  ([`docs/product/design-findings.md`](docs/product/design-findings.md)) trace every
  number, and [`docs/standards/design-playground.md`](docs/standards/design-playground.md)
  defines how the still-open axes resolve.
- [`docs/runbooks/ci-cd.md`](docs/runbooks/ci-cd.md) — the branch model, environments,
  workflows, and deploy matrix.
- [`docs/runbooks/observability.md`](docs/runbooks/observability.md) — the event taxonomy,
  dashboards, and the free-tier budget for analytics, flags, and MCP
  profiling. The behavioral layer — what humans do with the product, and
  how a number becomes a decision — lives in
  [`docs/product/data-playbook.md`](docs/product/data-playbook.md).
- [`docs/runbooks/dev-setup.md`](docs/runbooks/dev-setup.md) — local development: the
  Supabase stack, preview MCP via environment-variable headers, local
  MCP serving.
- [`docs/architecture/performance.md`](docs/architecture/performance.md) — why the app was slow,
  the architecture that fixes it (client cache → delta sync → prefetch),
  and the phase roadmap with budgets.
- [`docs/standards/performance-rules.md`](docs/standards/performance-rules.md) — **read
  before adding any new data stream or touching UI**: the checklist that
  keeps the app fast.
- [`docs/product/brand-guidelines.md`](docs/product/brand-guidelines.md) — the brand
  source of truth: name, tagline, voice, visual identity, and claim
  discipline. Every user-facing string derives from it.
- [`docs/product/content-and-discovery-guidelines.md`](docs/product/content-and-discovery-guidelines.md)
  — the editorial operating guide for public pages, docs, and blog:
  audience, pillars, article structures, SEO and agent-discovery rules,
  and the publishing checklist.
- [`docs/standards/documentation.md`](docs/standards/documentation.md)
  — the standard for internal docs and research: document types,
  metadata blocks, ownership and review triggers, and the PR checklist
  for documentation changes.

## Developing

```bash
pnpm install
supabase start && supabase db reset   # local Postgres + auth + realtime, seeded
pnpm dev:node                         # the app on :3000 (Node SSR — the local default)
```

The full command reference is in [`docs/runbooks/dev-setup.md`](docs/runbooks/dev-setup.md#commands).
`pnpm preflight` runs CI's always-on and client checks (format, lint,
typecheck, knip, unit tests, build); `pnpm preflight:full` adds the
server, database and edge-function checks. Pre-commit hooks format and
lint staged files automatically.

Branches: `main` = production, `preview` = integration. PRs target
`preview`; the release PR `preview` → `main` ships to production.
Pull requests are limited to the maintainer and invited collaborators —
outside contributions go through issues; see
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## Licence & contributing

Orbit is source-available under the PolyForm Noncommercial License
1.0.0: free for personal, research and noncommercial use; commercial use
needs a separate licence. See [`LICENSE`](LICENSE).

- **Found a problem or have an idea?** Open an issue; that is how outside
  contributors take part. See [`CONTRIBUTING.md`](CONTRIBUTING.md).
- **Want to contribute code?** Contact the maintainer through the
  [contact page](https://orbit.tejusgupta.dev/contact); collaborators are
  invited. See [CONTRIBUTING → Want to contribute code?](CONTRIBUTING.md#want-to-contribute-code).
- **Commercial use?** Ask for a commercial licence through the same
  contact page.
- **Security issue?** Follow [`SECURITY.md`](SECURITY.md); never a public
  issue.

Who maintains Orbit, how decisions are made, and how issues are triaged:
[`MAINTAINERS.md`](MAINTAINERS.md).

## Deployment

`vite build` emits the Cloudflare Worker + static assets; CI deploys on
merge (path-based: migrations → MCP function → worker). See
[`docs/runbooks/ci-cd.md`](docs/runbooks/ci-cd.md) for the full pipeline.
