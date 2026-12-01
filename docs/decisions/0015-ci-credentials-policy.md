# ADR-0015: CI credentials policy

**Status:** Accepted · **Date:** 2026-11-26 · **RFC:** none (pre-RFC process) · **Implementation:** partial

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-01

## Context

The threat: CI runs are a popular exfiltration target (malicious PRs,
compromised third-party actions, leaked logs). The ideal — per-run,
short-lived minted credentials via GitHub's OIDC federation — exists for
AWS/GCP/Azure/Vault. Neither Cloudflare nor Supabase supports OIDC
federation for their API tokens (verified against current docs: wrangler
in CI takes a static API token; Supabase CLI takes a static access token).
Minting per-run tokens via each provider's API would require storing a
_token-minting_ token (Cloudflare "API Tokens: Edit", Supabase
account-wide) — strictly more dangerous than the tokens being minted.
Rejected.

## Decision

Layered mitigation instead:

1. **PR runs touch zero provider credentials.** The quality workflow runs
   against the local Supabase stack only — no `SUPABASE_ACCESS_TOKEN`, no
   Cloudflare token, no DB passwords reach pull_request workflows at all.
   Deploy credentials exist only in the `preview` and `production`
   environments, which only protected-branch merges can enter.
2. **Minimum scope.** Cloudflare token: "Edit Cloudflare Workers" on this
   account + zone only. Supabase: `db push` uses the per-project DB
   password (`--remote=<db url>`, CLI 3.x's replacement for the deprecated
   `--db-url` — same URL, same credential), not the account-wide access
   token; the access token is used only for `functions deploy`.
3. **TTL + rotation.** Cloudflare tokens get a TTL (90 days) — expiry
   forces rotation; the calendar reminder is the rotation runbook.
   Supabase access token rotated quarterly.
4. **IP restriction: evaluated, dropped.** GitHub-hosted runner ranges are
   huge, rotate weekly, and maintaining the allowlist is a chore with
   modest security return. TTL + scope + env-gating carry the policy.
5. **GitHub hardening.** Default `GITHUB_TOKEN` read-only (set); fork PRs
   get no workflows (set); every workflow pins actions to full commit
   SHAs; per-workflow `permissions:` blocks; `persist-credentials: false`
   on checkout; no `pull_request_target` + PR-head checkout patterns,
   ever.
6. **Environments as the gate.** `production` requires a reviewer;
   `preview` is merge-gated. Credentials live in environments, not
   repo-level, wherever possible.

## Consequences

A compromised PR cannot reach any provider credential. A leaked deploy
token is time-bound, minimally scoped, and rotates. The residual risk — a
compromised runner during a deploy run — is bounded by TTL + scope +
rotation. When (if) Cloudflare or Supabase ship OIDC federation, this ADR
is superseded by a new one.

**Corrections (2026-12-01).** Item 4 repeated item 3's TTL and rotation
sentences word for word; the duplicate is removed. The Consequences called
a leaked token "IP-bound", which contradicts item 4 (IP restriction was
dropped); "IP-bound" is removed. Neither correction changes the decision.

## Verification

State on 2026-12-01: **partial.**

- Item 1 holds: `.github/workflows/quality.yml` and `pr-intel.yml`
  reference no `secrets.*`; deploy secrets appear only in jobs that run in
  the `preview` / `production` environments.
- Item 5 holds where code can show it: every `uses:` is pinned to a full
  SHA, every workflow has a top-level `permissions:` block, checkouts set
  `persist-credentials: false`, and no workflow uses `pull_request_target`.
- **Item 2 does not hold.** The "Push migrations" step also receives
  `SUPABASE_ACCESS_TOKEN` (`.github/workflows/deploy-preview.yml:186–187`,
  `.github/workflows/deploy-prod.yml:179–180`), so the access token is not
  limited to `functions deploy`.
- Token TTLs, rotation, token scopes and the `production` reviewer are
  provider/repository settings that can't be checked from code.
