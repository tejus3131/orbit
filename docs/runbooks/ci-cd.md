# CI/CD runbook

**Type:** Runbook  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last reviewed:** 2026-12-05  
**Last verified:** 2026-12-07  
**Describes:** current  
**Review trigger:** any workflow or deploy-matrix change (same-commit rule)  
**Purpose:** The branch model, environments, workflows, and deploy matrix.

The pipeline that enforces the architecture. Branch model and environments
are locked in [ADR-11..14](../decisions/README.md); this is the operating manual.

The 2026-12-05 verification pass checked every claim here against
`.github/workflows/*`, `package.json`, `wrangler.jsonc`, `env.ts` and the
source the workflows invoke. Provider-side facts (Cloudflare Access plan
limits and service-auth behavior, GitHub settings, the dashboard-only
configuration) are recorded from the providers and are not
repo-verifiable.

## Environments

|           | Local                                | Preview                             | Prod             |
| --------- | ------------------------------------ | ----------------------------------- | ---------------- |
| Supabase  | CLI stack (`supabase start`, :54321) | free project #2                     | free project #1  |
| Worker    | `pnpm dev:node` (:3000)              | `orbit-preview` + Access domain     | `orbit`          |
| MCP       | `supabase functions serve mcp`       | deployed to preview project         | deployed to prod |
| Data      | disposable (`db reset`)              | CI-owned test data                  | real             |
| Auth gate | none                                 | Cloudflare Access (email allowlist) | public           |

## Branch flow

```mermaid
flowchart LR
    F["feature branch"] -->|"PR → preview"| Q["quality gate + full sharded e2e (e2e-full)"]
    Q -->|merge| P["preview branch"]
    P --> D["path-based deploy → preview env"]
    D --> S["post-deploy smoke (#161)"]
    P -->|"PR → main + approval"| R["path-based deploy → prod"]
    R --> T["post-deploy smoke (#161)"]
```

Every PR to preview runs the **FULL sharded e2e suite** as a required
check (#303, the `e2e-full` gate): six shards on six local stacks
plus the canonical chain, in parallel. A regression in ANY journey —
smoke or not — fails the PR before merge; the "pass smoke, redden
preview after merge" incident class (#339's seed mention tripping j11)
is closed. (The original #302 design was GitHub's merge queue; the
queue is unavailable for personal-account repositories, so the suite
moved to PR level instead — same guarantee, no org transfer. The
workflows' `merge_group` triggers stay as inert groundwork if the
repo ever moves to an org.)

After every deploy's legs, the post-deploy smoke (`pnpm check:smoke`,
card #161) probes the deployed origin — pages, the 404, the service
worker and manifest, the MCP discovery documents, and an unauthenticated
MCP call's refusal — before the release step: a red smoke blocks the
tag, so the next deploy diffs from the last successful tag and re-ships
the change that failed. The probe comes from wherever GitHub runs it: from a
country Orbit is not open in, `/` answers 403 and the
smoke is red. Run the job again, or open that country
([posthog.md](posthog.md)). CI's browser coverage is the Playwright suite
in two places (#277/#303): every PR runs the full suite sharded
(`e2e-full`, W9) plus the path-gated network matrix (`network-matrix`,
W1), and the nightly run keeps the same suite on preview's tip (how to write
one: [`guides/testing.md`](../guides/testing.md)); all against the
local stack. The `@smoke` tag remains for fast LOCAL runs
(`pnpm test:e2e:smoke`) — it no longer gates PRs.

- `main`, `preview`: protected, PR-only, all checks required.
- Prod deploys require the `production` environment approval (the release
  click).
- Cut feature branches from `preview`; rebase before PR when `preview`
  moved.
- Merge methods: see [Merge methods](#merge-methods) — this file is the
  one place they are defined.
- **Exception — the Phase 0 pipeline itself**: PRs #41/#42 merged straight
  to `main` because the pipeline cannot gate its own birth (preview had no
  CI to run). A one-time bootstrap, recorded here so it stays one — every
  PR after this follows the flow.

## Workflows

### W1 — `quality` (pull_request, merge_group → preview, main)

Path-classified (the Docker stack is ~60% of a run and only matters when
server/DB code moved). On a `merge_group` ref (the queue candidate,
#302) there is no PR to diff — the candidate is the PR plus everything
merged since it was approved — so classify reports all-true, the draft
gates pass, and every job runs. (Inert groundwork for a possible org
transfer + queue; see Branch flow.)

| Job              | Runs when                                                                                                                                                                                                                                                                                                                                                                                      | What (package script)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Local equivalent                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `classify`       | always                                                                                                                                                                                                                                                                                                                                                                                         | paths-filter → ui / server / functions / docs / e2e / sync outputs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | —                                     |
| `docs`           | `**/*.md`, `scripts/check-docs.mjs`, `package.json`, or any deleted/renamed file (drafts included)                                                                                                                                                                                                                                                                                             | `pnpm docs:check` (`scripts/check-docs.mjs`: metadata header on every doc, relative links + anchors, cited repo paths exist). Node built-ins + git only, so no install                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `preflight`                           |
| `lint`           | always                                                                                                                                                                                                                                                                                                                                                                                         | `pnpm lint` (oxlint over `src/` + `scripts/`: Solid 2 rules, layer import rules, `no-console`; then `check-realtime`, `check-errors`, `check-auth-guards`, `check-write-path`, `check-server-imports` (L5: components importing server functions, a shrinking allow-list, #136) — `check-write-path` bans direct `.from(table).insert\|update\|delete\|upsert` writes in `src/lib`, with ADR-5's allow-listed exceptions in `scripts/check-write-path.mjs` — and `check-file-sizes` — the card #137 size ratchet: routes ≤ 300 lines, modules ≤ 1,000, tests and generated files excluded; the allow-list in `scripts/check-file-sizes.mjs` is empty today; an entry records the size it landed at, and the check fails when one grows, a new offender appears, or a listed file drops under its limit (then: shrink the list)) + `pnpm typecheck` (tsc) (drafts included)                                                                                                                                                                                                                                                                                                         | `preflight`                           |
| `format`         | always                                                                                                                                                                                                                                                                                                                                                                                         | `pnpm format:check` (prettier --check) (drafts included) — the commit hooks' backstop: a `--no-verify` commit still cannot merge                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `preflight`                           |
| `knip`           | always                                                                                                                                                                                                                                                                                                                                                                                         | `pnpm knip` (drafts included) — unused files/dependencies fail the PR; export-level findings are scoped out for now (cleanup follow-up)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `preflight`                           |
| `audit`          | always                                                                                                                                                                                                                                                                                                                                                                                         | `pnpm run audit` (script: `pnpm audit --prod --audit-level=high`) — a high-or-critical advisory in a **production** dependency fails the PR; reads `pnpm-lock.yaml` only, no install, no live resolution (#164)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `pnpm run audit`                      |
| `client`         | UI paths (`src/**`, `public/**`, `env.ts`, `vite.config.ts`, `wrangler.jsonc`, `scripts/boot-worker.mjs`, `scripts/boot-links.mjs`, `workers/**`, the client job's own gate scripts `scripts/check-bundle.mjs` + `scripts/check-lighthouse.mjs` + `scripts/check-lighthouse.test.mjs` — #159), `package.json`, `pnpm-lock.yaml`; non-draft                                                     | `pnpm build` (repo-level public `PREVIEW_*` vars — PR runs have no environment context) + `pnpm check:bundle` (#138: per-route initial-JS budgets, measured from the build output — a route over its ceiling fails the PR; the table only ever shrinks) + `pnpm check:worker-boot` (boots the built Worker under `wrangler dev --local` with placeholder `--var` values — no secrets, no real Supabase URL — probes `/_shell`, `/auth` and an unknown path, and fails on a startup error or unexpected status: CI builds the Worker but the e2e job serves the build with Node, so a Worker-only boot break — a top-level `new URL(…, import.meta.url)` once stopped every workerd isolate at startup — shipped green before #253) + `pnpm check:lighthouse` (#159: boots the built Worker the same way and runs lockfile-pinned lighthouse against the public pages — `/`, `/auth`, `/contact`, `/docs/mcp`, `/privacy` — with the pinned Playwright Chromium; LCP/CLS/TBT ceilings AND the four category-score floors (performance, accessibility, best-practices, SEO — each ≥ 0.9) in `scripts/check-lighthouse.mjs`, a page over one fails the PR) + `pnpm test:unit` (jsdom) | `preflight`                           |
| `server`         | server/DB paths (incl. `supabase/seed.sql`, `supabase/tests/**`), non-draft                                                                                                                                                                                                                                                                                                                    | `pnpm dev:stack` (local Supabase; a fresh runner's `supabase start` migrates + seeds — the reset CI used to run here redid it all, #307) + `pnpm db:types:check` (regenerates `src/types/database.generated.ts` from the stack; any `git diff` fails the PR — #155, the types file can never drift from the schema) + `pnpm test:server` (node; db-guards also self-seeds) + `pnpm test:db` (pgTAP)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `preflight:full`                      |
| `functions`      | `supabase/functions/**`, `supabase/migrations/**`, `supabase/tests/mcp_contract/**`, `scripts/run-mcp-contract.mjs`, non-draft                                                                                                                                                                                                                                                                 | `pnpm check:functions` (`deno check` + `deno lint` on the MCP function; `no-import-prefix` excluded — URL imports are the edge-function dependency pattern) + local stack (`pnpm dev:stack`, #307) + `pnpm test:mcp` (the contract suite: serves the function, then calls every registry tool — happy output shape, invalid input → typed `ORB_` error, out-of-scope → `ORB_OUT_OF_SCOPE`, and `tools/list` snapshots per permission set; PATs are minted at run time)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `preflight:full`                      |
| `network-matrix` | Sync-path PRs only (the classify `sync` output: the sync engine/outbox — `src/lib/sync/**` and the persisted board outbox `src/lib/board-outbox/**`, both split by domain card #137 — the offline/connectivity verdict, the retry policy, the service worker, the client cache, their chip/tray/banner surfaces, or the matrix's own files — the network matrix's watch list, #151); non-draft | `pnpm test:e2e:browsers` (Chromium headless shell + apt deps; binaries cached on the lockfile hash) + `pnpm dev:stack` (#307) + `pnpm test:e2e:network` (the network-condition matrix's own Playwright project; report + traces + videos uploaded as the `playwright-report` artifact on failure). The smoke journeys and the required browser gate moved OUT of this job in #303: every PR now runs the FULL suite as the `e2e-full` required check (W9), so a smoke leg here would duplicate a subset of it on the same stack; `@smoke` stays for fast local runs. Not in the required-check list (a non-sync PR reports it skipped — the `e2e-full` check carries the browser gate)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `preflight:full` + `test:e2e:network` |

Every job runs a `package.json` script, never an inline command, so CI
and local cannot drift — to change what a job checks, change the script.
`pnpm preflight` (format:check + docs:check + lint + typecheck + knip +
test:unit + build + check:worker-boot) covers every always-on job plus
`client` and `docs` with no Docker;
`pnpm preflight:full` adds `test:server`, `test:db`, `check:functions`,
`test:mcp` and `test:e2e` and so covers the whole workflow (needs the
local stack running, deno v2.9.8, and the Playwright browser from
`pnpm test:e2e:browsers`). The `audit`, `functions` and `docs` jobs run
their scripts with `--config.verify-deps-before-run=false` so pnpm 11
doesn't install deps they never use (audit and the `functions` job
install nothing at all).

The MCP contract suite (`pnpm test:mcp`, card #156) lives in
`supabase/tests/mcp_contract/` and is the only test that exercises the
edge function itself: `scripts/run-mcp-contract.mjs` serves
`supabase functions serve mcp`, the Deno suite seeds a scratch world,
mints connections with different permission shapes (unscoped legacy,
per-workspace consent, account-only, empty), and calls every tool in
the TOOLS registry — a coverage check fails the run if a registry tool
has no case. Tools that don't meet the invalid-input contract yet are
marked as expected failures with a note naming the gap; they are
reported, not hidden, and the list is the backlog for tightening them.
`tools/list` is snapshotted per permission set
(`supabase/tests/mcp_contract/snapshots.ts`): a registry or permission
change fails the suite until the snapshot is updated in the same PR —
that is the review gate for permission-set changes.

The `docs` job also runs on deleted or renamed files anywhere, because
removing a source file breaks every doc that cites it without touching
any Markdown. The rules it enforces are in
[`standards/documentation.md`](../standards/documentation.md) §3 and §8.

The `audit` job is **not** part of `preflight` on purpose: it queries
the npm registry (a network dependency `preflight` doesn't otherwise
have), so it stays a standalone script — run `pnpm run audit` by hand when
touching dependencies; CI runs it on every PR regardless.

`pnpm test:db` (= `supabase test db`) runs the pgTAP suites in
`supabase/tests/` against the seeded stack: function grants, the RLS
matrix (every public table), MCP per-op workspace isolation through
`mcp_exec`, and schema invariants. Known, not-yet-fixed gaps are
written as pgTAP `todo()` tests naming their follow-up — they print as
`Failed (TODO)` and do not fail the job; when the fix lands the test
passes and its `todo()` line is deleted.

**Zero provider credentials in this workflow** (ADR-15). A docs-only
PR runs the always-on jobs — `classify`, `lint` (lint + typecheck),
`format`, `knip` and `audit` — plus `docs`, and skips `client`,
`server`, `functions` and `e2e`.
(The header comment in `quality.yml` still says "lint+typecheck only";
that comment is stale, the jobs above are what runs.)

The promised PR-comment schema diff shipped as pr-intel's schema diff
report (W1b): the effective schema change against the base, built on
the runner's local stack — `db push --dry-run` against a remote would
need credentials a PR run must never have (ADR-15).

### W1b — `pr-intel` (pull_request, merge_group → preview, main)

`migration-guard` also reports on `merge_group` refs (it is a required
check; the queue candidate can contain a migration that only collides
against preview's moved tip — its diff base resolves from the event).
The PR-writing jobs (labels, tool report, schema diff) stay
pull_request-only: a queue ref has no PR to label or comment on.
The `pull_request` trigger includes `edited` (#304): a retitled or
re-targeted PR re-runs the gates — a green check must not survive a
state change.

**`hotfix-gate` (#304)** runs on PRs to `main` only. GitHub settings
cannot express "only a codeowner may merge to main" on a personal repo
(self-approval is blocked; queues are org-only), so the rule is
enforced in CI: the PR author AND every commit author/committer must
resolve to a CODEOWNERS owner of the changed paths, CODEOWNERS
evaluated at the merge base (never the head — a PR that rewrites
CODEOWNERS must not authorize itself), fail-closed on unparseable or
unresolvable owners, and the PR must not edit `.github/workflows/**`
(the head copy of a workflow is what executes — workflow changes can
never self-authorize; land them via the bypass, conspicuously). The
release PR (preview → main) is exempt from the per-commit and
workflow-tripwire checks — preview's pipeline already gated both —
but never from the owner checks. Failures surface as VIOLATION
(deliberate) or INCONCLUSIVE (retry or bypass per
[hotfix.md](./hotfix.md)). The logic lives in
`scripts/check-hotfix-gate.mjs` (unit tested).

Deterministic review aids; read-only except labels + two report
comments (MCP tools, schema diff):

- **Labels** (bot-owned; human labels never touched): `migration`,
  `mcp`, `server`, `client`, `docs`, `infra`, `sync-engine`, `cache`,
  `fold`, `e2e`, `misc` — computed from the diff, pruned when stale.
  The `e2e` label covers the Playwright suite's own paths (`e2e/**`,
  `playwright.config.ts`); `sync-engine` mirrors quality.yml's `sync`
  filter (engine + outbox, offline verdict, retry policy, service
  worker, their chip/banner surfaces) so a sw-only PR is a sync PR,
  not a misc one (#300). Same-repo PRs only (fork PRs run with a
  read-only token; the writes would 403).
- **Migration guard** (blocking, runs for every PR including forks):
  three checks over one merge-base diff. First: modifying, deleting, or
  renaming an existing migration fails the PR (L0 rule 1 — migrations
  are append-only; editing one desyncs every database that already
  applied it). Second: an **added** migration that makes a destructive
  change — drops or renames a table or column, changes a column's
  type, or truncates — fails unless the file carries an
  `-- expand-contract: <reason>` marker comment (L0 rule 12; the
  destructive-statement list and the marker grammar live in
  `scripts/check-migrations.mjs`, unit-tested like the commit
  grammar, and run on the runner's stock node — no setup step, no new
  action). Third: an **added** migration must number strictly above the
  highest number on the base tip (`scripts/check-migration-order.mjs`,
  card #271) — otherwise a rebase can renumber it under preview's and
  the next `supabase db reset` applies it out of order. The base tip is
  the PR's `base.sha` (the base branch's head at event time), not the
  merge base: a migration merged into preview mid-PR must collide too,
  and a later push re-checks against the moved tip. Diffs the
  **merge base**, not the branch tip, so a base
  branch that moved mid-PR can't false-positive. Only files the diff
  reports as added are linted — merged history is never re-checked.
  Fails closed: a failed diff is a red check, never "clean".
- **MCP tool report**: when `supabase/functions/mcp` changes, diffs the
  TOOLS array against the base and posts ONE comment (upserted per
  push) listing added/removed tools or noting behavior-only changes.
  Since the #137 split, the registry is spread across the `tools/`
  domain slices, so the report scans every `.ts` file under the
  function directory at each revision (pre-split revisions hold the
  names in `index.ts` — same regex either way) and counts changed
  lines across the whole function directory. The extractor is
  indentation-coupled, so when the head revision has `.ts` files under
  the function but yields zero tool names, the report appends a loud
  warning line (regex drift? review manually) instead of silently
  reading as clean (#279).
- **Schema diff report** (card #158; same-repo, non-draft PRs only):
  when the diff ADDS a migration, both schema states — the merge
  base's and the PR head's, the same diff point the guard uses — are
  applied to the job's own local stack (ADR-15: no credentials; the
  same pinned-CLI throwaway stack the quality `server` job builds),
  dumped (`public`, `storage`, `realtime`: tables, columns, policies,
  grants, triggers, function signatures/bodies) and the unified diff
  is posted as ONE comment, upserted per push and truncated at hunk
  boundaries under GitHub's 65,536-character body limit
  (`scripts/schema-diff.mjs`, `pnpm db:schema-diff` locally — unit
  tests pin the truncation). The base state is materialized in a temp
  workdir from `git archive` (HEAD's config.toml + the base's
  migrations) so the checkout is never touched; pg_dump's per-run
  `\restrict` token is stripped so no fake change ever appears. A
  migration with no effective schema change still gets a comment
  saying exactly that. **Not a required check, and it must stay that
  way** — a Docker hiccup can never block a merge. Cost: ~3–4 min on
  the runner (stack start + two `db reset`s + two dumps; measured
  locally at 17s start + 59s report with warm images), zero for PRs
  that add no migration. Drafts skip it (`ready_for_review` fires the
  job when a draft graduates) and so do fork PRs (the token is
  read-only; the comment cannot be posted).

Path-classification knowledge lives in quality.yml's filter and
pr-intel.yml's label regexes — keep them in sync when paths move.

### W1c — `pr-title` (pull_request → preview, main)

One job, seconds, zero secrets (event context only): the PR title must
follow the commit grammar owned by
[CONTRIBUTING.md → Commit and branch conventions](../../CONTRIBUTING.md#commit-and-branch-conventions)
— `type(scope): summary (#card)`, cards required for `feat`/`fix`. A
squash merge makes the title the commit subject, so this is what keeps
`git log` able to answer "why" and the release notes assemblable per
card. The grammar lives in `scripts/commit-conventions.mjs` (tested);
the commit-msg hook (commitlint) enforces the same thing locally, and
`edited` re-runs the check so a retitle re-checks. The job runs the
check on the runner's stock node — no pnpm/Node setup steps, same
pattern as pr-intel's migration guard (#279). Exempt:
`dependabot[bot]` PRs and the protected-branch plumbing PRs (the release
PR `preview` → `main`, whose title is
`release: ship preview to production (YYYY-MM-DD)`, and the
history-absorption PR `main` → `preview`) — dependency bumps and branch
plumbing are not card work. **Not a required check**; making it one is a
branch-settings change the maintainer owns.

### W2 — `deploy-preview` (push → preview, workflow_dispatch)

A deploy means **bring the preview environment to the state of the
branch**, not "ship this merge's delta". The `changes` job resolves the
diff base as the last **successful** deploy of the environment — the
latest `preview-r*` tag, which the release step writes only after every
leg passed — and diffs against it. The push event's `before` sha is
never consulted: diffing "what this merge changed" is state blindness
(a failed deploy would strand its migration until some merge happened
to touch the same paths). If the tag is missing (first run) or its
commit is not an ancestor of HEAD (untrustworthy history), the base is
treated as empty and **all legs deploy** — failing safe toward
over-deploy, since every leg is idempotent (`db push` applies only
missing migrations; functions/worker upload current code). Any merge to
the branch starts a run; a docs-only merge diffs to zero and skips in
~30s. The run number is sparse across skipped runs (`preview-r10` may
not exist); `sort -V` handles it.

Deploy matrix, **in order**, environment `preview` — the table
classifies **paths**; the diff window is "since the last successful
deploy":

| Changed paths (since last successful deploy)                                                          | Action                                                                          |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `workers/links/**`                                                                                    | `pnpm exec wrangler deploy --config workers/links/wrangler.jsonc --env preview` |
| `supabase/migrations/**`, `supabase/config.toml`                                                      | `supabase db push --remote=<db url> --yes` (preview)                            |
| `supabase/functions/**`                                                                               | `supabase functions deploy mcp --no-verify-jwt --yes` (preview)                 |
| `src/**`, `public/**`, `env.ts`, `vite.config.ts`, `wrangler.jsonc`, `package.json`, `pnpm-lock.yaml` | `CLOUDFLARE_ENV=preview vite build && pnpm exec wrangler deploy`                |

The links Worker goes first, before the migrations (→ [The links
Worker](#the-links-worker)).

Before `wrangler deploy`, on preview and production,
`scripts/keep-live-assets.mjs` copies the live version's scripts and styles
(the ones its `sw.js` names) into the new build. Cloudflare switches over in
about a minute; until then the old version can still answer with a page, and
without its files that page has no styling. It only warns when it fails.

`concurrency: deploy-preview` queues deploys (never cancels a
mid-deploy). A queued run may compute its base before the in-flight run
tags; it then deploys a superset of the strand — idempotent by design,
not a bug.

After the legs, the deploy job runs a **post-deploy smoke** step
(`pnpm check:smoke`, card #161) against `vars.VITE_APP_URL`, before the
release step and only when the worker or MCP function deployed — a
migrations-only deploy changed no code the probes could see. The
smoke is signature-free (maintainer decision on #161): the shell,
sign-in and landing pages and the catch-all 404, `/sw.js` and
`/manifest.webmanifest` (this deploy's asset layer), the OAuth
discovery documents, and an unauthenticated MCP POST's `401 -32001`
refusal — retrying propagation-shaped failures (network, 5xx, a
not-yet-live function's 404) against one bounded budget. Preview sits
behind Cloudflare Access: the human-surface probes carry the
`CF_ACCESS_*` service token (the same pair W6 rides); the
`/.well-known/*` and `/api/mcp*` probes carry nothing — those paths are
Access-bypassed, and the MCP proxy forwards request headers verbatim
to Supabase, so the pair must never reach it. A red smoke fails the job
before the release step and writes the failed checks plus the
[`rollback.md`](rollback.md) link to the run's job summary.

**Runbook:** a failed leg ships nothing and tags nothing; a red smoke
ships its legs but tags nothing — either way, fix, then
the **next merge** (or a manual `workflow_dispatch` — `force: true`
deploys every leg) heals it: the next run diffs from the last
successful tag and picks up everything stranded. **Dispatch with the
right ref**: `workflow_dispatch` defaults to the default branch — run
deploy-preview with ref `preview`, never `main` (dispatching from
`main` would bring preview to main's state; production is gated by its
environment approval, preview is not). The deploy job's
`if: migrations || functions || worker || links` gate is load-bearing — a no-op
run must never tag, or it would poison the next run's base.

### W3 — `deploy-prod` (push → main, workflow_dispatch)

Same tag-based diffing against **`release-r*`** (never `preview-r*`),
against prod refs, gated on the `production` environment approval.
`pnpm exec wrangler deploy` (no `--env` — top level IS production).
The post-deploy smoke (#161) runs here too, after the legs and before
the release step, on the same `worker || functions` condition — plain
probes, no Access token: production has no gate, and the `CF_ACCESS_*`
secrets don't exist on the `production` environment. After the
release-rN record, the **version-release step** (card #218) tags
`vX.Y.Z` and publishes a GitHub Release with CHANGELOG.md's section
for the shipped version (see [Releases](#releases-both-deploy-workflows)
below).

### Releases (both deploy workflows)

Every deploy is a visible release — no deploy happens without a record:

- **Tag + GitHub Release**: `preview-rN` / `release-rN` (N = workflow run
  number). Notes = a header (environment, legs deployed, commit link)
  plus **auto-generated notes**: every PR merged since the previous
  release _of the same environment_, with contributor credits — the
  changelog is the release history, assembled by GitHub. The same tag is
  baked into the build as `VITE_RELEASE` (the build step's env) and
  rides every telemetry event as the `release` super property
  ([`observability.md`](./observability.md)) — the perf dashboard's
  per-deploy slice, so a p95 shift is attributed to a deploy.
- **A mark in PostHog**: after the release record, both deploys send one
  `deployed` event (release, commit, what was deployed) with the public project
  key, so a chart can be read next to the releases. It never fails a deploy.
- **Versioned releases (`vX.Y.Z`, card #218)**: on top of its `release-rN`
  record, a production deploy that ships a new `package.json` version
  also tags `vX.Y.Z` and publishes a GitHub Release with **user-facing
  notes** — the CHANGELOG.md section for that version
  (`node scripts/release.mjs notes` prints it; a missing section falls
  back to GitHub's generated notes, so the step never fails a deploy
  whose legs already shipped). The tag's existence is the guard: a
  re-run, or a push that did not bump the version, finds the release
  already there and skips. Versioning is semver from **0.1.0**: a
  release holding a `feat` bumps the minor, anything else the patch
  (pre-1.0 has no major bumps — a breaking change is the maintainer's
  call). The bump lands on `preview` through a small chore PR (the
  branch is PR-only) before the release PR: run `pnpm release` to draft
  the next version's changelog section from the conventional commits
  since the last `vX.Y.Z` tag, edit it for people into CHANGELOG.md,
  then `pnpm release --apply` to write `package.json` and the MCP
  function's version together. The version shows in the app (profile
  page footer — version plus commit sha, baked by vite.config.ts's
  `define` from `GITHUB_SHA`) and in the MCP `initialize` reply's
  `serverInfo.version` (`supabase/functions/mcp/version.ts` — the bundle
  cannot import the repo root, so it is a copy written in lockstep and
  pinned equal by `src/lib/version.test.tsx`).
- **Deployment record**: one success `Deployment` on the `preview` /
  `production` environment per deploy — the Environments tab is the
  browsable deploy history. The record is the one the environment gate
  creates when the deploy job starts (its `ref` is the branch name, so
  the release step matches it by SHA, not by `ref`) and is marked
  success only in the release step, after every leg passed. A failed
  leg — or a red post-deploy smoke — never produces a success release:
  the release step runs after the deploy legs and the smoke, not
  instead of them.
- **Release PR merge method**: a merge commit — see
  [Merge methods](#merge-methods).

### W12 — `send-emails` (workflow_dispatch, started by `deploy-prod`)

Release, blog and policy emails ([ADR-0042](../decisions/0042-emails-need-an-approval.md)).

1. **Choose.** No file, no email, and each kind is its own choice:

   | Email                  | When                                                            | How to write it                                                          |
   | ---------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------ |
   | `release-X.Y.Z.md`     | Only when the maintainer asks for one. Most releases have none. | `node scripts/release.mjs email` drafts it from the changelog            |
   | `blog-YYYY-MM-DD.md`   | Weekly or every two weeks, when there are new posts             | `node scripts/release.mjs blog-email` lists the posts no email named yet |
   | `policy-YYYY-MM-DD.md` | Only when the terms or the policy change; a test asks for it    | By hand                                                                  |

2. **Look at it.** The preview deploy sends a test copy to preview's contact
   address, and the playground shows it under Emails.
3. **Approve the release.** The run page of `deploy-prod` shows the text above the
   approval. The deploy sends a test copy to the production contact address.
4. **Approve each email.** Every email has a `send-emails` run of its own, named
   after it, that waits for a `production` approval. Approve it, and it joins the
   queue: the first goes out at once, the others six hours apart, policy before
   release before blog ([ADR-0062](../decisions/0062-approved-emails-wait-in-a-queue.md)).
   Reject it, and nobody gets it. An unanswered one holds the less important ones
   for a day.

**To fix a text**, reject the `send-emails` run. The release stays live and nobody
got anything. Change the file through a PR and release again: that sends a new test
copy and asks again. A text that was approved cannot be changed.

**To go on** after a failure or the limit of 50 a day, do nothing: `email-queue`
(W13) does. Nobody gets an email twice.

**To send one now**, or to change the time between two: Actions → `send-emails` →
Run workflow, from `main`. Name the email and tick **Send now**; it may already
wait in the queue. Or leave the name empty and write the hours. Both ask for the
`production` approval. The page of every run says so too.

### W13 — `email-queue` (cron, every half hour; workflow_dispatch)

Asks production to send the approved email whose turn it is. No secret, no
approval: what may go out, and when, is decided in the database
(`news_email_turn`, `0187`). Most runs find nothing to do.

### Merge methods

The one place merge methods are defined; AGENTS.md and CONTRIBUTING.md
link here.

**No merge queue** (#302/#303): GitHub's merge queue is unavailable
for personal-account repositories, so `preview` merges are plain
squash merges after the PR-level `e2e-full` gate; the workflows'
`merge_group` triggers are inert groundwork for a possible org
transfer. `main` would have no queue either way: its merges (the
release PR and the history-absorption PR) are merge commits by
design, and a queue applies exactly one method.

| PR                                                           | Method                    | Why                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------ | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feature / fix / docs PR → `preview`                          | **Squash**                | One commit per PR on `preview`; the PR is the unit of review.                                                                                                                                                                                                               |
| Release PR `preview` → `main`                                | **Create a merge commit** | Squashing a release diverges `main` from `preview`: the squash commit exists only on `main`, so the next release's diff and commit list drift. The merge commit keeps the merge-base aligned, and rollback is a single revert of it. `main`'s ruleset allows merge commits. |
| History-absorption PR (`main` → `preview`, to re-align them) | **Create a merge commit** | Squash carries content but not history and re-breaks the merge-base.                                                                                                                                                                                                        |

After resolving conflicts in any merge commit, verify the tree is
marker-free before pushing: `git grep -n '^<<<<<<<\|^>>>>>>>' HEAD` must
return nothing.

### W4 — `keep-alive` (cron, weekly)

Ping both Supabase projects' REST endpoints (repo-level public variables)
so the free tier never pauses either project.

### W5 — `docs-staleness` (cron, weekly; workflow_dispatch)

Mondays 05:41 UTC. Runs `pnpm docs:stale` and writes the table to the
run's job summary: every doc whose **Last verified** is `unverified` or
more than 90 days old. Frozen evidence (`Describes: evidence`) is exempt.
Read-only (`contents: read`, no secrets, no install). It opens no issues
and posts no comments. Read the latest run's summary, then verify the
docs as cards
([`standards/documentation.md`](../standards/documentation.md) §7).
Local equivalent: `pnpm docs:stale`.

### W6 — `perf-nightly` (cron, nightly; workflow_dispatch)

04:17 UTC. Runs the perf journey (J10, `e2e/j10-perf-baseline.spec.ts`,
card #125) against the deployed preview once a night: dashboard → board
→ card → chat → back plus a warm board reopen, reading the app's own
perf marks (the `?perf=1` hook, `src/lib/perf.ts`) and harvesting every
server function's `Server-Timing` header (`src/server/server-timing.ts`).
`BASE_URL` (the preview `VITE_APP_URL` var) points
`playwright.config.ts` at the deployed origin — no local server, no
local stack; the journey's sign-in mints its magic link through
GoTrue's admin API (`SUPABASE_SECRET_KEY`, `E2E_PERF_EMAIL`/
`E2E_PERF_NAME`) and passes the Access gate by sending the
service-token pair (`CF_ACCESS_*`) on every request to the preview
origin and no other, so Supabase never sees it. Access issues no cookie
under strict service token authentication, which is why each request
carries the pair. Adding headers this way turns off the browser's HTTP
cache, so preview step wall times include refetched assets; the app's
perf marks are unaffected. The
artifact (`perf-journey.json`: step wall times, marks with warm/cold,
Server-Timing per server function) uploads on every outcome — green or
red, JSON only (the perf projects record no traces/videos/screenshots)
— and lands in the job summary; the preview column of
[`architecture/target.md`](../architecture/target.md) is filled from
≥ 7 days of these runs. **No PR trigger (ADR-15)** — scheduled and
dispatched runs only, `environment: preview` for the credentials.
The journey writes no data, so the perf account needs, once, a
workspace with a board that has at least one card: sign in to preview
with that account and create them. The notification → card open leg
(card #139) needs one mention notification addressed to the perf
account — and since #312 the run seeds it itself: before the journey,
`scripts/seed-perf-mention.mjs` exits 0 when any mention row already
sits in the perf inbox (idempotent, before anything is mutated);
otherwise it finds or creates a `seed-actor.<local-part>` of the perf
email via the GoTrue admin API (its password is rotated every run; no
stored secrets), joins it to the target workspace **as admin** (the
boards ladder answers a plain member with NULL — both the comments
RLS and the fan-out's access check need non-null `user_board_access`;
boards are private by default), and writes one `[Perf](user:…)` card
comment through `mcp_add_comment` — the database's own mention
fan-out inserts the row, the exact production path. The manual step
is gone; the one-time workspace/board/card setup above remains.
Local equivalent: `pnpm test:e2e:perf` (the local build + stack; its
numbers are target.md's "local stack" column).
After the journey, **`pnpm check:perf`
([`scripts/check-perf-budgets.mjs`](../../scripts/check-perf-budgets.mjs), #159)
evaluates the artifact's marks against the budgets of
[`architecture/performance.md`](../architecture/performance.md) → Budgets
(warm open ≤ 100 ms, cold open ≤ 1.5 s, revalidate ≤ 300 ms p95) and
fails the run on a regression — the perf-marks' CI gate. The journey
itself asserts instrumentation only (a wall-clock bound there would
flake on CI noise); this step is the tripwire, on the quietest fabric
the repo measures. A red budget row is a regression to investigate, not
noise to mute.

### W7 — `scorecard` (push → preview, weekly cron)

Mondays 06:53 UTC, and on every push to `preview` (the default
branch) — card #164. OSSF Scorecard analyzes this repository's
supply-chain posture (SHA pinning, token permissions, CI hardening,
branch protection) and publishes the result to the Scorecard API; the
README badge (`api.scorecard.dev`) shows the latest published run.
**Never on pull requests**: the action's supported triggers are
`push`/`schedule` (`pull_request`/`workflow_dispatch` are upstream
experimental), and `publish_results: true` imposes its own workflow
restrictions (steps limited to the OSSF-approved actions, no
`env:`/`defaults:` anywhere, `id-token: write` on the analysis job
alone). Read-only apart from that one write: no repository secret is
read anywhere (the OIDC token is the runner's GitHub identity), the
results (JSON) land as a 5-day `scorecard-results` artifact, the
`summary` job (`actions: read`) prints every check's score as a table
on the run's summary page, and the
code-scanning upload is skipped because it would need
`security-events: write` — more write surface than publishing
requires. A rejected publish is a warning annotation, not a red run
(the action's default — an API outage shouldn't fail CI); the action's
own job summary reports whether the results were published (its
`results_published` output). No local equivalent (Scorecard scores the
repository as hosted, not a checkout).

### W8 — `network-nightly` (cron, nightly; workflow_dispatch)

03:41 UTC. Runs the network-condition matrix (card #151,
`e2e/net-matrix.spec.ts` — offline, slow 3G, flaky hops, reconnect
and expired sessions over the core journeys; how to write one:
[`guides/testing.md`](../guides/testing.md) → The network-condition
matrix) against a production build served by Node on the local stack,
the same shape the e2e job runs: `pnpm test:e2e:network` selects the
matrix's own Playwright project (`chromium-network`, gated by
`E2E_NETWORK` in `playwright.config.ts`). PRs run the matrix only when
the diff touches its watch list (W1's `sync` classify output — the
sync engine/outbox, offline verdict, retry policy, service worker,
client cache and their surfaces); the nightly runs it regardless so a
condition regression is caught within a day even when no such PR
lands. Report, traces and videos upload as `playwright-report` on
failure, same as the e2e job. **No PR trigger (ADR-15)** — scheduled
and dispatched runs only; the job needs no credentials at all (the
stack is local, sign-in links come from its Mailpit).
Local equivalent: `pnpm test:e2e:network` (needs the local stack).

### W9 — `e2e-full` (pull_request, merge_group, pull_request → main; cron nightly; workflow_dispatch)

The full Playwright suite, sharded — now the PR-level required e2e
gate (#303), not just the merge/nightly backstop. Every PR to preview
runs the whole suite (six shards + the canonical chain, in parallel,
all green required via the `gate` check `e2e-full`): a regression in
ANY journey fails the PR before merge. The nightly 02:27 UTC run
re-tests preview's tip. The push-to-preview re-run retired in #324:
the squash merge ships the tree the PR gate passed, so the re-run only
re-rolled racy journeys and painted preview red with no code change.
The one gap it closed — preview moving between a PR's run and its
merge, since neither ruleset requires up-to-date branches — the
nightly catches within a day. The former quality `e2e` smoke job retired in the same change;
its network-matrix leg lives on as quality's `network-matrix` job.

**`main` PRs (hotfixes and releases) run the suite too.** For hotfix
PRs ([rollback.md §5](./rollback.md)) it is load-bearing: a hotfix
branch's diff has never been e2e-tested anywhere, and it ships
straight to prod — the suite is the only browser gate it gets. Release
PRs pay a redundant run (every commit already passed the suite at its
PR gate, and preview's tip nightly); the cost is one uniform rule
(~6 min on a flow that already waits on approval) instead of a
hotfix-only carve-out that the next reader must re-verify. The
required-check flip: `e2e-full` joins BOTH rulesets' lists.

- **`shard` (matrix 1..6):** Playwright's own `--shard=i/6` split of
  the `chromium` project (`pnpm exec playwright test --project=chromium
--shard=i/6` — called directly, because pnpm forwards a literal `--`
  to the script and the flag would be read as a file filter). The rt v2
  journeys (board, chat/comments, workspace, dashboard, inbox, proof) run
  in this project like any other since #296 removed the `rt_v2_*` flags
  and their forced-flag servers. Each
  job builds its own production build on :3000 and its **own** local
  Supabase stack (`dev:stack` — fresh-init migrates + seeds, #307) — journeys in different
  shards are physically isolated and cannot resync each other's
  observers, so sharding strengthens the quiet-fabric guarantees rather
  than weakening them. The `setup` project runs in full in each shard
  (it is a project dependency). `fail-fast: false` so one red shard
  never cancels its sibling mid-run; each shard uploads its own
  `playwright-report-shard-N` artifact on failure. Every job that
  starts a stack first shrinks the runner's ephemeral port range
  (`sysctl net.ipv4.ip_local_port_range=32768 54320`, same in every
  stack job repo-wide — quality's, pr-intel's schema-diff and
  network-nightly too): the default range (32768-60999) includes
  the stack's 54321-54324, and a kernel-chosen outbound port can
  collide with Docker's bind ("address already in use" — hit twice
  before the fix).
- **`canonical`:** the measurement chain (J6's zero-refetch, r126's
  exact push counts, the card-rename zero-observer wire) on its own
  quiet stack via `pnpm test:e2e:canonical` — `E2E_CANONICAL_ONLY`
  swaps the chain's `chromium` dependency for `setup` (which mints the
  `e2e/.auth/*.json` sign-in states — the chain reached `setup` only
  through `chromium`, so dropping it alone left the first run without
  storage states) in `playwright.config.ts`, because physical
  isolation replaces the wait-for-quiet ordering; the three canonical
  files still serialize through their project dependency chain exactly
  as a local `pnpm test:e2e` run orders them.
- **One journey at a time:** `playwright.config.ts` runs one worker,
  so journeys never overlap on a stack; speed comes from the shards.
  Journeys take `test` from `e2e/support/test.ts`, which fails any
  journey that leaves the shared seed changed
  ([`guides/reliable-tests.md`](../guides/reliable-tests.md)).
- **`repeat` (PRs to preview):** spec files the PR adds or changes run
  three times with no retry, so a racy journey fails its own PR.
  Import-only edits do not count; canonical, network and perf specs are
  not in the `chromium` project and are skipped.
- **Flaky results:** a PR passes when a retry succeeds. The scheduled
  and dispatched runs (and `network-nightly`) use
  `--fail-on-flaky-tests`, so a flaky journey turns them red.
- **`gate` (reports as `e2e-full`):** the required check's stable
  name. Branch protection needs one check name and a matrix job
  reports as `shard (1)`…`shard (6)` — names that change with the
  shard count. The gate job needs the shards, canonical and repeat jobs and
  reports their verdict; it adds no runner minutes. The explicit `name:
e2e-full` is what makes the check findable in the required-checks
  picker. The gate runs with `if: !cancelled()` and FAILS itself when a
  needed job failed or was cancelled — a needed job's failure skips its
  dependents by default, and a skipped required check reads as passing
  to branch protection, which would let a red shard merge.
- **No credentials, on every trigger (ADR-15):** pull_request,
  scheduled, dispatched AND merge_group runs — no environment, and
  every stack is local. The job needs no credentials at all — sign-in
  links come from its stacks' Mailpit, same as the quality
  `network-matrix` job.
- The perf journey (J10) stays where it was: `perf-nightly` (W6)
  against deployed preview. The network matrix stays in the quality
  `network-matrix` job (sync-path PRs) and `network-nightly` (W8).

Local equivalent: `pnpm test:e2e` (the whole suite on one stack; sharding
is a CI-only split).

### W10 — `backport` (push → main)

Every PR merged to main must reach preview, or the next release train
regresses the fix (#304). For each PR in the push range, `git cherry
origin/preview <merge-sha>` finds stranded patches; each gets a
cherry-pick pushed to a `backport/#N` branch plus an ISSUE — never a
bot PR, because GITHUB_TOKEN events trigger no workflow runs: a
bot-opened PR would sit at "Expected — waiting for e2e-full" forever.
The maintainer opens the PR from the branch next morning
(maintainer-attributed → all checks run). Conflicts open an issue with
the file list instead. `git cherry` patch-id semantics make a
divergently-resolved fix show as unbackported on purpose — surface it,
don't force it. Idempotent: existing `backport/#N` branches and open
`backport`-labeled issues skip. Job token: `contents: write` (branch
push only — rulesets cover main/preview), `issues: write`,
`pull-requests: read`; no secrets; never fires on pull_request
(ADR-15).

### W11 — `ruleset-drift` (cron daily, workflow_dispatch)

Asserts the settings the hotfix system depends on (#304): the required
checks on both rulesets, the bypass list on Protect main (exactly the
maintainer, `bypass_mode: pull_request` — `always` would open direct
pushes to main), the production environment (required reviewers, branch
policy, no admin bypass), and — the blind spot — that every required
check NAME is still reported by some workflow (a renamed gate leaves
the ruleset green while every PR blocks at "Expected"). Failures label
INFRA (API 403/5xx after retries — loud but not drift; never change
settings in response) or DRIFT (restore the documented state, or
update the tripwire's `EXPECTED_*` in the same deliberate edit).
Transport: the built-in GITHUB_TOKEN (zero stored secrets; the
endpoints are public-readable but anonymous REST shares a 60/hr
per-IP pool on hosted runners). Scheduled workflows auto-disable
after ~60 days of inactivity — this repo merges often; re-enable by
hand if it ever lapses.

## Wrangler environments

`wrangler.jsonc`: top level IS production (worker `orbit`, prod
Supabase URL in `vars`); `env.preview` deploys as `orbit-preview`
with the preview project's URL. **The environment is selected at BUILD
time** (`CLOUDFLARE_ENV=preview vite build`): the Vite plugin flattens
the generated `dist/server/wrangler.json` for that environment, and
`--env` at `wrangler deploy` time has no effect on a flattened config —
the first preview deploy shipped to prod because of exactly that
(caught in the run log: `Uploaded orbit`, prod URL in bindings).
Custom domains are attached in the dashboard (they survive deploys;
`routes` stays out of the config so deploys never fight the dashboard).
**The workers answer on their custom domains only**: `workers_dev` and
`preview_urls` are `false` in `wrangler.jsonc`, for both environments.
The preview custom domain is Access-protected and a workers.dev address
would bypass it. Turning it off in the dashboard is not enough: without
the setting in the config, every `wrangler deploy` turns it on again.
`scripts/wrangler-config.test.mjs` keeps both settings off.

**Placement (ADR-0027):** both environments run Smart Placement —
`"placement": { "mode": "smart" }` at `wrangler.jsonc`'s top level,
inherited by `env.preview` at the flattening, so each worker places
near its own Supabase project's region (free plan included). Static
assets are unaffected: with asset-first routing (no `run_worker_first`)
they still serve from the data center nearest the request, and
`run_worker_first` must not be adopted while placement is on (Cloudflare
places the whole Worker as one unit; every asset request would travel
to the placed location first). Placement takes effect up to ~15 minutes
after a deploy and needs multi-location traffic; until then the API
reports `INSUFFICIENT_INVOCATIONS`. To see where a request ran: the
`cf-placement` response header (`remote-XXX` = routed by placement,
`local-XXX` = ran near the request) or
`GET /accounts/{account_id}/workers/services/{worker_name}` (status
`SUCCESS` = placed). A deploy never waits for the analysis. The
keep/revert gate is [`target.md`](../architecture/target.md) → Smart
Placement before/after; reverting is deleting the block.

Secrets per env: `wrangler secret put SUPABASE_SECRET_KEY --env preview`
vs no flag for prod. Same for `RESEND_*`, `VAPID_*`.

## The links Worker

`workers/links/` is a second Worker that reads public web pages for link
previews ([ADR-0052](../decisions/0052-links-show-where-they-lead.md)):
`orbit-links` in production, `orbit-links-preview` in preview. Wrangler builds
it from source, so here `--env preview` at deploy time **does** choose the
environment; without it the command deploys production. The workflows always
name one, and `workers/links/config.test.ts` checks that they do.

- **Order.** It is deployed before everything else. Cloudflare refuses to deploy
  a Worker whose service binding names a Worker that does not exist, and a
  refusal at this point leaves the environment untouched.
- **First time.** The deploy creates it. Nothing to set up in the dashboard: no
  domain, no secret. The API token must be allowed to edit Workers of the whole
  account, not only of `orbit`.
- **Check it.** It has no address to open. Cloudflare dashboard → Workers &
  Pages → `orbit-links` → Logs: one line per read with `outcome` and `ms`, never
  the address. `status-530` is a name that led to a private address, or to none.
- **Removing it** goes the other way round: first Orbit without the binding,
  then the Worker.

## Secrets (GitHub)

Same name, different value per environment — the workflow declares
`environment:` and GitHub injects the right set; no env-branching in
workflow code.

| Name                            | Type                | `preview` env                                                                                                                                                     | `production` env               |
| ------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `CLOUDFLARE_API_TOKEN`          | Secret              | preview CF token                                                                                                                                                  | prod CF token                  |
| `SUPABASE_ACCESS_TOKEN`         | Secret              | same (both-project token)                                                                                                                                         | same                           |
| `SUPABASE_DB_PASSWORD`          | Secret              | preview DB password                                                                                                                                               | prod DB password               |
| `CF_ACCESS_CLIENT_ID`           | Secret              | Access service token ID (also the perf journey, W6, and the post-deploy smoke, W2)                                                                                | —                              |
| `CF_ACCESS_CLIENT_SECRET`       | Secret              | Access service token secret (also the perf journey, W6, and the post-deploy smoke, W2)                                                                            | —                              |
| `SUPABASE_SECRET_KEY`           | Secret              | perf-nightly sign-in (W6, #125)                                                                                                                                   | —                              |
| `E2E_PERF_EMAIL`                | Secret              | perf account email (W6)                                                                                                                                           | —                              |
| `E2E_PERF_NAME`                 | Secret              | perf account display name (W6)                                                                                                                                    | —                              |
| `HOG_PERSONAL_API_KEY`          | Secret              | PostHog personal API key with `error_tracking:write` — the source-map upload's key (card #122; **not yet set** — the upload step skips with a notice until it is) | same                           |
| `CLOUDFLARE_ACCOUNT_ID`         | Variable            | same                                                                                                                                                              | same                           |
| `SUPABASE_PROJECT_REF`          | Variable            | preview ref                                                                                                                                                       | prod ref                       |
| `SUPABASE_POOLER_HOST`          | Variable            | preview pooler host                                                                                                                                               | prod pooler host               |
| `VITE_SUPABASE_URL`             | Variable            | preview project URL                                                                                                                                               | prod project URL               |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Variable            | preview publishable key                                                                                                                                           | prod publishable key           |
| `VITE_APP_URL`                  | Variable            | preview app URL (also W6's `BASE_URL`)                                                                                                                            | prod app URL                   |
| `VITE_CONTACT_EMAIL`            | Variable            | `support@preview.orbit.tejusgupta.dev`                                                                                                                            | `support@orbit.tejusgupta.dev` |
| `VITE_POSTHOG_KEY`              | Variable            | PostHog ingest key (public-by-design; details in [posthog.md](./posthog.md))                                                                                      | same                           |
| `VITE_APP_NAME`                 | Set in the workflow | `Orbit Preview` (deploy-preview.yml: the build and the smoke check)                                                                                               | unset, so `Orbit`              |
| `VITE_APP_ENV`                  | Variable            | `preview`                                                                                                                                                         | `production`                   |
| `POSTHOG_PROJECT_ID`            | Variable            | the PostHog project id (publishable; the source-map upload's target, card #122; **not yet set**)                                                                  | same                           |
| `POSTHOG_APP_HOST`              | Variable            | PostHog app host (default `https://us.posthog.com`; set only for EU cloud)                                                                                        | same                           |

`SUPABASE_ACCESS_TOKEN` is passed to **both** Supabase steps of each
deploy workflow: "Push migrations" and "Deploy MCP edge function"
(`deploy-preview.yml` and `deploy-prod.yml`, the `env:` of each step).
`db push` authenticates to the database with `SUPABASE_DB_PASSWORD` in
the `--remote` URL, but it also receives the access token. ADR-15 item 2
says the access token is used only for `functions deploy`; that is not
true today — see [ADR-0015 → Verification](../decisions/0015-ci-credentials-policy.md#verification).

A third step uses the token: "Set the auth emails"
(`node scripts/auth-emails.mjs`) runs after the worker leg and gives Supabase
Auth the texts of [`src/lib/emails.ts`](../../src/lib/emails.ts). It changes
the subject and the text of four emails and no other setting. The token needs
the `auth_config_write` and `project_admin_write` permissions (**Auth config** and
**Project settings**, both read and write). Without them Supabase refuses, the step warns,
the old texts stay, and the deploy goes on.

The CF Access pair is for the preview runs behind the human
gate — the nightly perf journey (W6, #125) and the post-deploy
preview smoke (W2, #161) ride it today. The MCP surface itself is
Access-bypassed (see the preview access map below); MCP clients connect
with Orbit's own OAuth, identical to prod.

Repo-level **variables** (scheduled workflows run outside environments):
`PREVIEW_SUPABASE_URL`, `PREVIEW_SUPABASE_PUBLISHABLE_KEY`,
`PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY` — public-by-design
values for the keep-alive pings; the quality `client` job's build also
reads the `PREVIEW_*` pair (a PR run has no environment context).

**PostHog (one project, both environments — [posthog.md](./posthog.md)):**
`VITE_POSTHOG_KEY` + `VITE_APP_ENV` as environment variables on
`preview` and `production` (the deploy workflows pass them to the build;
the SDK talks to our own origin — the worker's /ingest proxy forwards to
PostHog); `POSTHOG_HOST` rides `wrangler.jsonc` vars, `POSTHOG_KEY` is a
wrangler secret per env (public-by-design value, kept out of the repo);
the MCP edge function reads `POSTHOG_HOST`/`POSTHOG_KEY`/`APP_ENV` from
Supabase function secrets. **Source maps** (card #122): both deploy
workflows run `hog error-tracking process` between build and wrangler
deploy, keyed to the same release label the events carry
(`preview-rN` / `release-rN`) — gated on `HOG_PERSONAL_API_KEY` +
`POSTHOG_PROJECT_ID`, **not yet set**, so the step skips with a notice
and source-mapped stacks stay NOT MET until the maintainer adds them
([posthog.md](./posthog.md) → source maps).

Supabase token scope (least privilege): Migrations + Edge Functions
read-write on both projects; everything else None. Function secrets
(`APP_ORIGIN`, `MCP_PUBLIC_URL`) are set **once per project in the
provider** — CI deploys things that live in the repo; configuration that
lives in the provider stays in the provider.

Credentials policy: [ADR-15](../decisions/0015-ci-credentials-policy.md) — PR runs get zero provider
credentials; deploy tokens are scoped, TTL'd, and rotated. Cloudflare
does **not** support per-Worker token scoping — the two-token split buys
independent rotation and audit trail, not access isolation. Wrangler
runtime secrets (the required server vars `SUPABASE_PUBLISHABLE_KEY`
and `SUPABASE_SECRET_KEY`, plus `RESEND_*`, `VAPID_*` and `POSTHOG_KEY`)
live in Cloudflare, not GitHub — `SUPABASE_URL` rides `wrangler.jsonc`
`vars` per env, and CI's `server` job passes placeholder values for its
tests (`quality.yml`); no GitHub secret or variable holds any of them.

## Dependencies

Dependabot opens its pull requests once a week: one for all small updates, one for
each new major version. Work through them as they come, and leave none open at a
release:

1. `gh pr list --author app/dependabot` and the
   [security alerts](https://github.com/tejus3131/orbit/security/dependabot).
2. `pnpm outdated` shows the rest, also what `.github/dependabot.yml` holds back.
   Each hold has a reason next to it. When the reason is gone, remove the hold.
3. Green checks: merge. Red checks: fix our code in a branch of our own with the same
   update. Dependabot closes its pull request when that lands.

Read the notes of a Solid release even when it is a patch. Since 2.0.5 writing to a
signal or a store in `onCleanup` is an error in development (return the cleanup from
the effect or from `onSettled` instead). Between 2.0.4 and 2.0.6 `snapshot` stopped
unwrapping stores inside a plain object, which would have ended offline saving without
an error.

## CI hardening checklist (enforced in every workflow)

- `permissions:` block per workflow — top level read-only:
  `contents: read` everywhere, plus `pull-requests: read` on `quality`
  (its paths-filter lists changed files via the API) (#164:
  Scorecard's Token-Permissions check requires the top level to stay
  non-write). Every write lives on
  the one job that uses it; a job-level block replaces the whole
  default, so those jobs list their read scopes too. Deploy jobs
  (W2/W3): `contents: write` + `deployments: write` for the release
  tag/notes and the deployment record — the deploy legs themselves
  authenticate with environment secrets, not the job token. pr-intel's
  `classify` job (W1b): `pull-requests: write` + `issues: write` for
  labels and the report comment. Scorecard's analysis job: the one
  `id-token: write` — the minimum the OSSF publish API accepts (W7).
  No PR-triggered job writes except `classify` and `schema-diff`
  (W1b), which run for same-repo PRs only.
- Every `uses:` pinned to a **full commit SHA** (not tags).
- `persist-credentials: false` on checkout steps.
- No `pull_request_target` with PR-head checkout — ever.
- Deploy jobs reference environment secrets only (`environment: preview`
  / `production`), so PR runs cannot read them.
- **Workflow changes update this file in the same commit** — the docs
  are the contract; behavior that outlives its documentation is a bug.
  (This rule exists because the drift bit three reviews in a row.)

### CLI inventory & policy (every external CLI in CI)

Every CLI any workflow invokes, its pin, and its CI-safety requirement.
Adding a CLI to any workflow means adding its row here in the same
commit — the #84 merge shipped the first-ever `functions` deploy leg and
it died on a missing `--yes` the migrations leg had already learned.

| CLI          | Pin                                                         | Where invoked                                                                                                                                                                               | CI-safety rule                                                                                                                                                                                                                                                          |
| ------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm`       | `packageManager: pnpm@11.14.0` + action                     | every job                                                                                                                                                                                   | `--frozen-lockfile` on install — never resolve deps live                                                                                                                                                                                                                |
| `node`       | `node-version: 24` (setup-node)                             | every job                                                                                                                                                                                   | major pinned; patch floats with the distro — acceptable                                                                                                                                                                                                                 |
| `supabase`   | `version: 3.4.0` (setup-cli action)                         | quality + pr-intel schema-diff (local stack), deploy-preview/prod (remote)                                                                                                                  | **every remote-mutating command carries `--yes`** — `db push` and `functions deploy` both; CI has no terminal to answer prompts                                                                                                                                         |
| `deno`       | `deno-version: v2.9.8` (setup-deno action)                  | quality `functions` job (`pnpm check:functions`, `pnpm test:mcp`)                                                                                                                           | typecheck is read-only; the contract suite talks only to the CLI-served local function — no remote, no credentials                                                                                                                                                      |
| `playwright` | devDependency `@playwright/test`, lockfile-pinned (^1.65.1) | quality `e2e` job (`pnpm test:e2e:browsers`, `pnpm test:e2e`), perf-nightly (`pnpm test:e2e:browsers`, `pnpm test:e2e:perf`), quality `client` job (`pnpm test:browsers:lighthouse` — #159) | invoked via package scripts (`pnpm exec`), never `npx`; browsers come from the pinned version's own download, cached on the lockfile hash                                                                                                                               |
| `lighthouse` | devDependency `lighthouse`, lockfile-pinned (13.x — #159)   | quality `client` job (`pnpm check:lighthouse`)                                                                                                                                              | invoked via `node <resolved cli>` from the lockfile install, never `npx`; drives the pinned Playwright Chromium (`CHROME_PATH`); measures the built Worker with placeholder `--var` values — no secrets, ADR-15                                                         |
| `wrangler`   | devDependency, lockfile-pinned (^4.169.1)                   | deploy-preview/prod (`pnpm exec wrangler deploy`)                                                                                                                                           | invoked via `pnpm exec`, **never `npx`** — npx silently downloads latest on resolution failure, floating the deploy version                                                                                                                                             |
| `hog`        | `1.1.1` + pinned SHA-256 (GitHub-release SHA256SUMS)        | deploy-preview/prod source-map upload (card #122)                                                                                                                                           | downloaded in a plain step, NOT via `PostHog/setup-hog` — the repo's action allow-list rejects unlisted actions and fails the run at **startup with zero jobs**; the step fetches the release's SHA256SUMS and refuses to run if it no longer matches the pinned digest |
| `gh`         | preinstalled on ubuntu-latest (floats)                      | deploy-preview/prod release steps, scorecard `summary` job                                                                                                                                  | `GH_TOKEN` set explicitly; every command fully-argued (no interactive paths) — floats are acceptable, gh's release/API surface is stable                                                                                                                                |
| `jq`         | preinstalled on ubuntu-latest (floats)                      | scorecard `summary` job (results JSON → summary table)                                                                                                                                      | read-only formatting of the run's own artifact — no pin needed                                                                                                                                                                                                          |
| `curl`/`git` | runner image                                                | keep-alive (curl), pr-intel + deploy-preview/prod `changes` (git), quality `docs`, docs-staleness                                                                                           | read-only usage — no pin needed                                                                                                                                                                                                                                         |
| `diff`/`tar` | runner image                                                | pr-intel schema-diff (`scripts/schema-diff.mjs`) — the unified diff of the two dumps; extracting the base's migrations                                                                      | local read-only usage (tar writes only to the job's temp dir) — no pin needed                                                                                                                                                                                           |

## Preview access setup (one-time)

1. DNS: `preview.<domain>` CNAME → the preview worker (Cloudflare zone).
2. Zero Trust → Access → self-hosted app for that hostname; policy:
   emails in the allowlist. Free up to 50 users. Add a **Service Auth**
   policy too: the perf nightly (W6) and the post-deploy smoke (W2)
   pass the gate with the `CF_ACCESS_*` service token, and a service
   token only authenticates under a Service Auth policy — the email
   allowlist alone would turn their every request away.
3. **Access bypass apps** (protocol plumbing — never app surfaces):
   - `/.well-known/*` — OAuth discovery, public by design. It must cover
     every path, not just one document: `oauth-authorization-server`
     (RFC 8414) and `oauth-protected-resource` + its path-inserted form
     `oauth-protected-resource/api/mcp` (RFC 9728 — the discovery URLs
     MCP clients fall back to when a 401 has no `WWW-Authenticate`).
   - `/api/mcp*` — the MCP machine surface: register (RFC 7591,
     unauthenticated by design, rate-limited), token, protocol, resource
     metadata. The PAT (`Bearer orb_…`) is its security model — identical
     to prod, which has no Access on the app domain.
     The rule: bypass paths are protocol plumbing, never app surfaces. All
     MCP endpoints are open — the entire machine surface lives under
     `/api/mcp*` (the PAT, `Bearer orb_…`, is its security model, identical
     to prod, which has no Access on the app domain). Only human-facing
     pages stay behind Access: the UI routes, plus `/mcp/authorize` (the
     browser consent page — a UI surface, not a protocol endpoint).
4. Preview Supabase: auth site URL + redirect URLs = preview domain;
   signups invite-only.
5. No preview PAT is stored: the post-deploy smoke (#161) checks the
   unauthenticated refusal only, so it needs none. If a later card adds
   token-based checks, mint and store the PAT then — a repo secret
   nothing reads is inventory drift. The Playwright J2
   journey mints its own through the real consent flow.

## Local development

Commands, the local default (`pnpm dev:node`), and the seeded accounts
live in [`dev-setup.md`](./dev-setup.md). Which local command mirrors
which CI job is the "Local equivalent" column of the W1 table above.

`supabase db reset` rebuilds local from migrations — the only way local
schema ever changes. It then loads `supabase/seed.sql` (deterministic
fixtures). The seed is local/CI only: the deploy workflows run
`supabase db push` without `--include-seed`, which applies migrations
and never the seed.

## Known gotchas

- `pnpm dev` (workerd) can't reach local Supabase Realtime; `pnpm dev:node`
  is the local default ([`dev-setup.md`](./dev-setup.md)).
- Public repo: fork PRs get no secrets (fine — same-repo branches do).
- `.env.production` is deleted from the repo — builds read `VITE_*` from
  CI environment variables. Its old values (public URL + publishable key)
  live in git history; they're public-by-design, so no rotation needed.
