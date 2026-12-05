# Hotfix runbook

**Type:** Runbook
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-06
**Last verified:** 2026-12-06
**Describes:** current

A hotfix is a change that must reach production **without waiting for
the preview leg** — prod is broken and the normal pipeline is too
slow. This runbook is the whole path: who may ship one, what gates it,
what the escape hatch is, and what must happen the morning after.

The system design was reviewed from three angles (gut-check, security,
incident-ops); the load-bearing decisions are recorded in
[ci-cd.md](./ci-cd.md) and on the design card (#304).

## Who may ship a hotfix

**Only a CODEOWNERS owner** — on this solo-maintained repo, the
maintainer. This is enforced by the `hotfix-gate` required check
([pr-intel.yml](../../.github/workflows/pr-intel.yml)), because GitHub
settings cannot express it on a personal repo:

- Required approvals / code-owner review **deadlock** — GitHub blocks
  self-approval, so with one account every PR would wait forever.
- Merge queues, team reviews, deployment gates are **org features**.

So the enforcement lives in CI: a PR to `main` fails `hotfix-gate`
unless the PR **author** and every **commit author/committer** resolve
to a CODEOWNERS owner of the changed paths (CODEOWNERS evaluated at
the **merge base**, never the PR head — a PR that rewrites CODEOWNERS
must not authorize itself). Fork PRs from non-owners fail the same way.

**Honest scope:** a stolen maintainer token _is_ a codeowner. The gate
is mistake-proofing and fork defense — the true boundary is the
**production environment approval click** in deploy-prod, which no CI
green can skip. And content that merges to preview reaches prod through
the release PR, whose diff review is the control there.

## The path (measured: ~32 min detection → deployed)

1. **Decide: rollback first** ([rollback.md](./rollback.md)). A Cloudflare
   version rollback is instant; a hotfix only carries this weight when a
   rollback isn't the answer.
2. **Branch from `main`** — `fix/hotfix-<slug>`. Do NOT branch from a
   release tag: deploy-prod only ever deploys `main`, so a tag-based
   branch ships the identical delta anyway. Instead, spend 10 seconds
   knowing what else ships:
   `git log --oneline release-r$(git tag -l 'release-r*' | sort -V | tail -1 | sed 's/release-r//')..origin/main`
3. **Patch** — minimal diff, one fix, no drive-bys. If it needs a
   migration: expand-only (the destructive-change lint enforces the
   marker), read the schema-diff PR comment before merge (it is the
   only migration review you get at 2am), and remember `supabase db
push` applies **all pending migrations**, not just yours — check the
   backlog first.
4. **PR to `main`** — title `hotfix: …` or `fix(…): …` (the grammar is
   enforced by pr-title; the title is convention, not authorization).
   The required gates run: classify, lint/format/knip + client/server/
   functions (quality), migration-guard, **e2e-full** (the full sharded
   suite, ~6 min) and **hotfix-gate**.
5. **Merge** (merge commit — main's ruleset allows nothing else).
6. **Deploy** — deploy-prod runs; **the production approval click is
   the last human gate.** Merged ≠ live: nobody else deploys it for
   you. `can_admins_bypass` is false on the production environment, so
   the click cannot be skipped even by a bypassed merge.
7. **The backport is automatic.** backport.yml cherry-picks the fix
   onto a `backport/#N` branch and opens an issue (a bot-opened PR
   would never run its checks — GITHUB_TOKEN events trigger no
   workflows). Next morning: open the PR from the branch, let the checks
   run, merge. On cherry-pick conflict the issue lists the conflicted
   files — resolve by hand; a divergent fix preview applied differently
   must be surfaced, not force-picked.

## The escape hatch: the bypass actor

The maintainer is the **sole named bypass actor** on the Protect main
ruleset. When a required check blocks a legitimate 2am hotfix, bypass
deliberately:

```bash
gh pr merge <N> --merge --admin
```

**Blast radius — read this before using it:**

- Bypassing skips **pending checks too**. **Never bypass a running
  suite** — that ships untested code; only bypass a _read_ failure.
- The bypass actor is configured with **`bypass_mode: pull_request`**
  — it permits `gh pr merge --admin` but does NOT open direct pushes
  to main. (An `always`-mode actor would make `git push origin main`
  possible too — do not configure that.) The production approval click
  still gates deploys regardless.
- There is **no API-queryable bypass record** on a personal account
  (the audit log is org/enterprise-only). The morning-after trail is:
  the merged PR's checks tab, the rules insights page, and
  `hotfix.md` discipline below.

**Expected bypasses** (recognize them in ten seconds; do not normalize
anything else):

- an **e2e-full flake** (measured 1-in-8 early on) — read the failure
  first; bypass only a genuine flake, rerun otherwise;
- a gate **INCONCLUSIVE** (API 403/5xx after retries, or a commit whose
  author and committer both resolve to no login — the annotation names
  the email);
- **workflow-change PRs** — by design: hotfix-gate fails any PR that
  edits `.github/workflows/**`, because the head copy of a workflow is
  what executes; land such PRs through the bypass so the change is
  conspicuous. This includes the **routine release PR whenever the
  release cycle touched CI** (most cycles do): the release PR carries
  preview's workflow edits to main and merges via `--admin`, by design
  — that is the normal path for CI changes, not an erosion of it;
- **unowned-path files** — a changed path whose CODEOWNERS rule has
  only team/email owners (which authorize nothing on a personal repo)
  is a VIOLATION by fail-closed design; fix the rule or bypass;
- **gate/CODEOWNERS self-repair** — a broken CODEOWNERS fails the gate
  on the very PR that fixes it; same for the gate's own workflow.

**Log it:** add one line to the postmortem (or the PR description)
naming the bypass and why. The drift tripwire cannot detect bypass
_use_ — it watches settings _drift_ (a bypass changes no settings).
That division of labor is deliberate.

## The drift tripwire

[ruleset-drift.yml](../../.github/workflows/ruleset-drift.yml) runs
daily and asserts: the required checks (e2e-full, hotfix-gate), the
bypass list (exactly the maintainer), the production environment's
reviewers/branch-policy/no-admin-bypass, and that every required check
**name** is still a name a workflow actually reports (a renamed gate
leaves the ruleset green while every PR blocks at "Expected"). Failures
are labeled **INFRA** (API unavailable — do not change settings in
response) or **DRIFT** (settings genuinely differ from the documented
state — restore them, or update the tripwire in the same edit if the
change was deliberate). One caveat: the REST API returns the bypass
list only to write-access callers, so the tripwire's read-only token
SKIPS the bypass assert with a warning when the field is not visible —
verify the bypass list by hand after the flip (Settings → Rules →
Protect main).

Scheduled workflows auto-disable after ~60 days of repo inactivity;
this repo merges often, but if the tripwire ever stops firing, Actions
→ ruleset-drift → Enable.

## Bootstrap order (already done, kept for the record)

1. The next release PR landed (e2e-full.yml reached main) — before it,
   PRs to main were hard-blocked at "Expected".
2. This system's PR landed (gate + backport + tripwire + this runbook).
3. The ruleset flip: add `hotfix-gate` to Protect main's required list
   and the maintainer as the sole bypass actor — the same edit updates
   the tripwire's `EXPECTED_*` env ([ci-cd.md](./ci-cd.md) → The ruleset
   flip).
