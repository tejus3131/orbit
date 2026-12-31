# Rotate secrets

**Type:** Runbook
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-01
**Describes:** current
**Purpose:** Every credential and configuration value Orbit depends on: where it lives, how to rotate it, how to check the rotation worked, and how often.

> **Maintainer-run.** Rotating needs provider dashboards and the
> credentials themselves. Agents never read, print, or set secret values
> (AGENTS.md → Hard rules). This page names secrets and says where they
> live. It never contains a value.

Policy: [ADR-15](../decisions/README.md). PR runs touch no provider credentials,
deploy credentials live only in the `preview` / `production` GitHub
environments, tokens are minimally scoped, and they're rotated on a
cadence. [ci-cd.md](ci-cd.md) → Secrets is the configuration record.
This page is the operating procedure.

## Inventory

There are four places a value can live. Same-named values differ per
environment unless noted.

### A. GitHub environment secrets (`preview`, `production`)

Used by the deploy workflows (`.github/workflows/deploy-preview.yml`,
`.github/workflows/deploy-prod.yml`) and, where noted in the table,
`perf-nightly.yml`.

| Name                      | Used by (workflow step)                                                   | Scope                                                                        | Cadence                         |
| ------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------- |
| `CLOUDFLARE_API_TOKEN`    | "Deploy worker" (`pnpm exec wrangler deploy`)                             | One token per env. "Edit Cloudflare Workers" on this account + zone (ADR-15) | **90-day TTL** (ADR-15)         |
| `SUPABASE_ACCESS_TOKEN`   | "Deploy MCP edge function"; also passed to "Push migrations"              | Account-level personal access token, same value in both envs                 | **Quarterly** (ADR-15)          |
| `SUPABASE_DB_PASSWORD`    | "Push migrations" (inside the `--remote` pooler URL)                      | Per-project Postgres password                                                | Yearly, or on suspicion         |
| `CF_ACCESS_CLIENT_ID`     | "Post-deploy smoke" (preview, `pnpm check:smoke`); also perf-nightly (W6) | Cloudflare Access service token (preview only)                               | With the service token's expiry |
| `CF_ACCESS_CLIENT_SECRET` | Pair of the above                                                         | Pair of the above                                                            | Same                            |

### B. GitHub variables (public by design, not secrets)

They're listed so a rotation doesn't miss a dependent value. Environment
vars on `preview` / `production`: `CLOUDFLARE_ACCOUNT_ID`,
`SUPABASE_PROJECT_REF`, `SUPABASE_POOLER_HOST`, `VITE_SUPABASE_URL`,
`VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_CONTACT_EMAIL`, `VITE_APP_URL`,
`VITE_POSTHOG_KEY`, `VITE_APP_ENV` (all read by the workflows' "Build"
step). Repo-level vars for `.github/workflows/keep-alive.yml`:
`PREVIEW_SUPABASE_URL`, `PREVIEW_SUPABASE_PUBLISHABLE_KEY`,
`PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY`.

**Coupling:** a publishable key appears twice per environment (the
`VITE_SUPABASE_PUBLISHABLE_KEY` env var **and** the repo-level
`*_SUPABASE_PUBLISHABLE_KEY` var), plus once as a Worker value (C below).
Rotate all copies together.

### C. Worker runtime values (Cloudflare, per Worker)

Declared and validated in `env.ts` (`server` block). Read from
`process.env` at boot, so they rotate without a rebuild. `orbit` is
production (top level of `wrangler.jsonc`). `orbit-preview` is
`env.preview`. Set with `wrangler secret put <NAME>` (prod) or
`wrangler secret put <NAME> --env preview`.

| Name                                     | Required?                | What breaks without it                                                                            | Cadence                                                         |
| ---------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `SUPABASE_SECRET_KEY`                    | yes (`env.ts`)           | Server admin client (`src/server/supabase.ts`) fails, and the Worker fails env validation at boot | Yearly, or on suspicion                                         |
| `SUPABASE_PUBLISHABLE_KEY`               | yes (`env.ts`)           | Every server fn's Supabase client                                                                 | With the project's publishable key                              |
| `RESEND_API_KEY`                         | optional                 | Invite emails fall back to a copyable link                                                        | Yearly                                                          |
| `RESEND_FROM`                            | optional                 | Same                                                                                              | n/a (not a secret)                                              |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | optional                 | Web push off (in-app notifications still work)                                                    | **Only on compromise** (see below)                              |
| `VAPID_SUBJECT`                          | optional (has a default) | n/a                                                                                               | n/a                                                             |
| `POSTHOG_KEY`                            | optional                 | Server-side flag evaluation falls back to registry defaults                                       | n/a (public-by-design project token)                            |
| `POSTHOG_ERASE_KEY`                      | optional                 | Analytics of deleted accounts are not erased; they wait in the database until the key is back     | a new personal key with `person:write`, then delete the old one |

`SUPABASE_URL`, `SUPABASE_REGION` and `POSTHOG_HOST` are plain `vars` in
`wrangler.jsonc`. The region is where that project's database is (Supabase →
Project Settings → General): change it whenever the project moves, or every agent
call crosses the distance several times.
They're not secrets.

### D. Supabase Edge Function secrets (per project, function `mcp`)

Read with `Deno.env.get` in the `supabase/functions/mcp/` modules
(`http.ts`, `oauth.ts`, `telemetry.ts`). Set in the
dashboard (Edge Functions → Secrets) or with
`supabase secrets set --project-ref <ref> NAME=…`. CI never sets them
(ci-cd.md: "configuration that lives in the provider stays in the
provider").

| Name                                     | Source                   | Purpose                                                                |
| ---------------------------------------- | ------------------------ | ---------------------------------------------------------------------- |
| `APP_ORIGIN`                             | set by maintainer        | OAuth issuer / consent page origin                                     |
| `MCP_PUBLIC_URL`                         | set by maintainer        | Advertised resource URL (`<app>/api/mcp`)                              |
| `POSTHOG_HOST`, `POSTHOG_KEY`, `APP_ENV` | set by maintainer        | `mcp_tool_call` telemetry (skipped when absent)                        |
| `SUPABASE_URL`                           | injected by the platform | Client URL                                                             |
| `SUPABASE_SECRET_KEYS`                   | injected by the platform | The function reads the secret key named `default` for its admin client |

### E. Values not held by CI

- **MCP personal access tokens** (`orb_…`): rows in `public.api_tokens`
  (only the SHA-256 hash is stored). Each user revokes their own from
  the profile / connection page. See "Leaked user token" below.
- **The preview PAT** that ci-cd.md → Preview access setup step 5
  says to store as a repo secret. No workflow reads one today.

---

## Procedures

General pattern for every rotation: **create new → install new →
verify → revoke old.** Never revoke first. Every deploy path is
idempotent, so a forced redeploy is a safe way to prove a new credential
works.

### CLOUDFLARE_API_TOKEN (every 90 days, per environment)

1. Cloudflare dashboard → My Profile → API Tokens → create a token with
   the same permissions as the old one ("Edit Cloudflare Workers"
   template, restricted to this account + zone), **TTL 90 days**. Name it
   with the env and the expiry date.
2. GitHub → Settings → Environments → `preview` (or `production`) →
   update `CLOUDFLARE_API_TOKEN`.
3. Verify: Actions → `deploy-preview` → Run workflow, **ref `preview`**,
   `force: true`. The Worker leg must succeed. For production, dispatch
   `deploy-prod` from `main` with `force: true` (it waits for the
   environment approval).
4. Revoke the old token in Cloudflare.
5. Set the next reminder for 7 days before the new TTL.

### SUPABASE_ACCESS_TOKEN (quarterly)

1. Supabase dashboard → Account → Access Tokens → generate a new token.
   Give it the minimum scopes ci-cd.md records (Migrations, Edge
   Functions, Auth config and Project settings, all read and write, on both
   projects) if the token UI offers scoping.
   Otherwise it's account-wide; note that in the reminder.
2. Update the secret in **both** the `preview` and `production`
   environments (it's the same value in both).
3. Verify: force-dispatch `deploy-preview` (ref `preview`). The "Deploy
   MCP edge function" leg must succeed.
4. Revoke the old token.

### SUPABASE_DB_PASSWORD

1. Supabase dashboard → Project settings → Database → reset the database
   password. This affects every client using the password: the pooler URL
   in CI, and any local `psql` sessions. App traffic goes through the API
   keys, not this password.
2. Update `SUPABASE_DB_PASSWORD` in that GitHub environment straight
   away.
3. Verify: force-dispatch the deploy. "Push migrations" should finish
   with "Remote database is up to date" (or apply pending migrations).

### Supabase API keys (`SUPABASE_SECRET_KEY`, publishable key)

1. Supabase dashboard → Project settings → API keys. With the
   publishable/secret key model you can create a second secret key next
   to the old one. **Verify in dashboard** which key model each project
   uses.
2. `wrangler secret put SUPABASE_SECRET_KEY` (add `--env preview` for
   preview). Wrangler deploys a new Worker version when a secret changes.
3. Verify: sign in and open a board on that environment. Check Workers
   Logs for env-validation or auth errors.
4. Revoke the old key.

Publishable key: same pattern, but update **all four** copies (B and C
above) before revoking. The `VITE_` value is baked into the bundle, so it
needs a Worker rebuild: force-dispatch the deploy after updating the
variable.

The MCP function reads the secret key named `default` from the injected
`SUPABASE_SECRET_KEYS`, so a project must always have a key with that
name. **Verify in dashboard** how replacing it behaves before rotating it.

### Legacy API keys and the legacy JWT secret

Orbit uses neither: no `anon` or `service_role` key, and sessions are
signed with Supabase **JWT Signing Keys**. Retire them per project, in
this order:

1. Deploy the app and the `mcp` function from a commit that reads only the
   new keys, and verify both (sign in, open a board, one MCP
   `tools/list` and one `tools/call`).
2. Check anything outside this repository that calls the project
   (webhooks, cron jobs, scripts, MCP clients with a pasted key).
3. Project settings → API keys: disable the legacy keys. This can be
   undone if something was missed.
4. Project settings → JWT Keys: the current key should be an asymmetric
   signing key. Revoke the previous legacy (HS256) key only after step 3
   and after old access tokens have expired.

### JWT Signing Keys (asymmetric)

Everyday session checks verify access tokens **locally** (#127):
`requireUser` (`src/lib/require-user.ts`) calls `auth.getClaims()`,
which validates the token's signature and expiry against the project's
JWKS (`/.well-known/jwks.json`, cached 10 minutes per server process).
That local path exists only while the project signs with an asymmetric
key, so a signing-key rotation is also an application-behavior event:

1. **New key first.** Add the new asymmetric key in project settings →
   JWT Keys before any revocation; the JWKS then serves both keys and
   `getClaims` keeps verifying either token vintage locally.
2. **Then revoke the old key** only after outstanding access tokens
   minted with it have expired (they live at most 1 hour). Until then
   both keys must stay listed.
3. **Verify**: sign in on preview, open a board (the local gate), and
   run a sensitive action (rename a connection on `/connection` — the
   fresh gate). No `auth` round trip should appear in Server-Timing for
   the first; the second shows exactly one.
4. If a project signs symmetrically (HS256, no `kid`), `getClaims`
   falls back to a network `getUser()` call — correct but without the
   round-trip saving. The hosted preview and production projects, and
   the local dev stack (verified: ES256 + `kid`, JWKS served at
   `/.well-known/jwks.json`), all sign asymmetrically; a project that
   regresses to a symmetric key silently loses the local path — watch
   for a `getUser` round trip reappearing in Server-Timing on everyday
   actions.

### Supabase function secrets (`APP_ORIGIN`, `MCP_PUBLIC_URL`, `POSTHOG_*`, `APP_ENV`)

These are configuration, not credentials (`POSTHOG_KEY` is
public-by-design). Change them with `supabase secrets set`. Verify with
an MCP `initialize` + `tools/list` from a client, and fetch
`<MCP_PUBLIC_URL>/.well-known/oauth-protected-resource`.

### RESEND_API_KEY (yearly)

1. Resend dashboard → API Keys → create a sending-only key for the
   verified domain.
2. `wrangler secret put RESEND_API_KEY` (per env).
3. Verify: invite a test address from a workspace's members page on
   preview. The email arrives. If it doesn't, the UI falls back to a
   copyable link, so a broken key fails **quietly**. Check Resend's logs.
4. Delete the old key in Resend.

### VAPID keypair (only on compromise)

`.env.example` documents **one keypair for all environments**:
subscriptions bind to the public key. Rotation breaks web push for every
existing subscriber:

- `syncSubscription` in `src/components/PushSetup.tsx` reuses any
  existing browser subscription without comparing its
  `applicationServerKey` with the server's current key, so browsers keep
  the old-key subscription.
- `src/server/push.ts` only drops a subscription on 404/410. Push
  services reject a mismatched VAPID signature with a different status,
  so stale rows are never cleaned up.

Before rotating: land a change that unsubscribes and re-subscribes when
the keys differ. Then generate a new pair (the `node -e` one-liner in
`.env.example`), `wrangler secret put` both halves on **both** Workers,
and verify push to a test device.

### Cloudflare Access service token (`CF_ACCESS_*`)

Zero Trust → Access → Service Auth → create a new token, update both
preview secrets, delete the old one. Nothing in CI uses it today, so
nothing in CI can break. Confirm by searching for the names under
`.github/workflows/`.

### Leaked user token (`orb_…`)

Tokens are per user and hashed at rest. The owner revokes it from the
profile page's API tokens / connection page (`src/routes/home/agents/`).
If the owner isn't reachable, the maintainer deletes the row from
`public.api_tokens` (matched by `id` or `name`, never by asking for the
plaintext). The edge function looks up the token on every request, so
revocation takes effect immediately.

## On suspicion of a leak

1. Rotate the affected credential using the procedure above. Skip the
   "verify before revoke" wait if the leak is confirmed.
2. Check the provider's audit trail: Cloudflare audit log, Supabase
   project logs, GitHub Actions run history for unexpected
   `workflow_dispatch` runs.
3. Open an incident ([incident.md](./incident.md)), SEV2 at minimum.

## Checklist

- [ ] Calendar reminders exist: CF tokens (each env, 7 days before TTL), Supabase access token (quarterly)
- [ ] Rotation done new → install → verify (forced deploy) → revoke old
- [ ] Every copy of a coupled value updated (publishable key ×4)
- [ ] No secret value pasted into an issue, PR, log, card, or this doc
- [ ] `docs/runbooks/ci-cd.md` still matches the inventory above (any drift goes in a PR to that file)
