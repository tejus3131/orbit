# Contributing to Orbit

Thanks for your interest in contributing. Orbit is a solo-maintained
project with a locked architecture — the fastest way to help is to read
the docs below before writing code, so your change fits the system
instead of fighting it.

## How contributing works

**Issues are the contribution path.** The branch ruleset locks `preview`
and `main`, so pull requests are limited to the maintainer and invited
collaborators — outside PRs cannot be merged. Open an issue instead; the
maintainer takes it from there.

Issues are not a formality: a well-researched issue — clear reproduction,
root-cause analysis, a proposed solution that fits the architecture — is
the way in. Someone who consistently shows up in issue discussions with
good analysis can be invited as a collaborator, at which point the PR
workflow below applies to them too.

## Want to contribute code?

Outside pull requests aren't accepted, but code contributors are welcome
by invitation ([ADR-0020](docs/decisions/0020-source-available-issues-only.md)).
Contact the maintainer through the
[contact page](https://orbit.tejusgupta.dev/contact) or at
`support@orbit.tejusgupta.dev`, with the subject "Contributor: <your
GitHub username>", and include:

- your GitHub username;
- what you want to work on: an existing issue or Orbit card number, or a
  short description;
- issues, discussions or other work that show how you approach problems
  (a well-researched issue on this repo counts most);
- whether you've read [`docs/architecture/overview.md`](docs/architecture/overview.md) and
  the layer contracts for the area you'd touch.

The maintainer may invite you as a collaborator
([`MAINTAINERS.md` → Becoming a collaborator](MAINTAINERS.md#becoming-a-collaborator)). From then on the
[branch flow](#branch-flow) and PR rules below apply to you.

## Project licence

Orbit is source-available under the PolyForm Noncommercial License
1.0.0: free for personal, research and noncommercial use; commercial use
needs a separate licence ([`LICENSE`](LICENSE)). By contributing, you
agree your contributions are licensed under the same licence. For a
commercial licence, use the [contact page](https://orbit.tejusgupta.dev/contact).

## Setting up

Local setup and the command reference live in
[`docs/runbooks/dev-setup.md`](docs/runbooks/dev-setup.md): Node 24 + pnpm, Docker for the
Supabase stack, `pnpm dev:node` as the local dev server, and
`supabase db reset` as the only way local schema changes.

## Read the docs in this order

1. [`docs/architecture/overview.md`](docs/architecture/overview.md) — the locked
   architecture. Structural changes must not contradict it; if a change
   should change the doc, change the doc in the same PR.
2. [`docs/architecture/layers/`](docs/architecture/layers/) — per-layer contracts (L0 database →
   L5 views). Your change belongs to a layer; obey its contract.
3. [`docs/decisions/README.md`](docs/decisions/README.md) — decision records. Check before
   proposing anything already decided.
4. [`docs/runbooks/ci-cd.md`](docs/runbooks/ci-cd.md) — branch model and environments.
5. [`docs/standards/performance-rules.md`](docs/standards/performance-rules.md) — the 13
   rules; check your change against them.
6. [`docs/runbooks/observability.md`](docs/runbooks/observability.md) — event taxonomy.

## Branch flow

This section is for the maintainer and invited collaborators — the only
people who can push branches and open mergeable PRs.

- Branches are `feat/*` or `fix/*` → PR → `preview` (CI + preview
  deploy) → release PR `preview` → `main` (production deploy).
- Never push directly to `preview` or `main` — the ruleset blocks it.
- Merge methods (squash for feature PRs, a merge commit for release and
  history-absorption PRs) are defined in
  [`docs/runbooks/ci-cd.md` → Merge methods](docs/runbooks/ci-cd.md#merge-methods).

## What "ready to merge" means

Run the full gate before opening a PR:

```bash
pnpm preflight       # format:check + docs:check + lint + typecheck + knip + client tests + build (no Docker)
pnpm preflight:full  # preflight + server tests + deno check of the MCP function
```

`preflight` matches CI's `format`, `lint`, `knip` and `client` jobs;
`preflight:full` adds the `server` and `functions` jobs and needs the
local Supabase stack (`supabase start && supabase db reset`) plus deno.
Run `:full` when you touched server/DB code or `supabase/functions/`.

Commits are self-sufficient (build, typecheck, and tests pass at that
commit) and do one thing. PRs should be reviewable in one sitting —
under roughly 400 changed lines of real code; split anything bigger.

The PR template (`.github/pull_request_template.md`) asks for evidence
per area touched: screen recordings for UI, tests for server/data, tool
tests plus a docs update for MCP. Fill in the areas that apply; an
unchecked area means the reviewer has to ask for it.

Things that will get a PR sent back:

- A merge commit with conflict markers — verify with
  `git grep -n '^<<<<<<<\|^>>>>>>>' HEAD` before pushing.
- An edited merged migration — never edit one; write a new migration.
- New realtime channels, denormalized copies, or refetch storms — this
  fails the canonical test: _a one-row change updates every surface in
  one frame, with zero refetches or resyncs._

## Reporting problems

- Security issues: follow [`SECURITY.md`](SECURITY.md) — do not open a
  public issue.
- Bugs, feature requests, docs problems and MCP / agent integration
  problems: use the [issue forms](https://github.com/tejus3131/orbit/issues/new/choose).
- Usage questions: open a
  [discussion](https://github.com/tejus3131/orbit/discussions).

For everyone outside the collaborator team, this section is the whole
workflow — report through issues and discussions; the maintainer handles
the code change. How issues are labelled, accepted and turned into Orbit
board cards, and the response times to expect, are in
[`MAINTAINERS.md`](MAINTAINERS.md#issue-triage-policy).
