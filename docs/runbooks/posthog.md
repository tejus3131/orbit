# The PostHog project — settings, environments, and flag governance

**Type:** Runbook  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-27  
**Last verified:** 2026-12-31  
**Describes:** current  
**Review trigger:** PostHog settings, environments, or flag governance change  
**Purpose:** The operational record of the PostHog integration and flag governance.

The operational record of Orbit's PostHog integration (ADR-8 chose the
stack; ADR-17 defines the flag contract; the runtime is
`src/lib/flags/`). What exists, how it is configured, and who may change
what — so "why is this set this way" never needs re-deriving.

## The project

One PostHog Cloud project, **Free (no-card) tier**. Free monthly
allowances are the design constraint, not an accident:

| Allowance       | Limit (free tier)             | Consequence in this repo                                                                                                                                     |
| --------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Events          | 1M/mo                         | the lean taxonomy + batched sinks ([`observability.md`](./observability.md) rule 1)                                                                          |
| Flag requests   | 1M/mo (first bucket included) | request-scoped SSR evaluation, lazy: a route that reads no flag makes no `/flags` call; workspace override changes reload once per switch, not per component |
| Session replays | 5K/mo                         | every allowed visit, until a month nears the limit ([`observability.md`](./observability.md) rule 2)                                                         |

The **no-card** posture is deliberate: usage stops at the free limits
instead of billing, so quota exhaustion is a "flags fall back, replays
stop" event, never an invoice. Every registered flag declares the
fallback served in that state ([`feature-flags-and-ui-playground.md`](../standards/feature-flags-and-ui-playground.md)).

- **No Group Analytics** — a paid add-on billed across all identified
  events (excluded by ADR-8's $0 rule). The project has no group types;
  workspace targeting uses the transient person-property override
  instead. Do not enable it.
- **Privacy posture (project settings):** IP anonymization ON (PostHog
  drops the IP from every ingested event); session recording ON for
  every visit whose owner allowed it — the SDK config masks
  every text node, attribute, and input in a recording; autocapture ON
  for the friction signals with `mask_all_text` +
  `mask_all_element_attributes` (dead/rage clicks are read as rates per
  element, never as content); a test-account filter excludes internal
  traffic from insights. The taxonomy's no-PII rule is the parent
  policy ([`observability.md`](./observability.md) rules 2–3).
- **Server-side flag evaluation** uses the public `POST /flags?v=2`
  endpoint (project token only, no secret on the evaluation path, no
  sensitive data returned). Verified live: distinct-ID conditions and
  `person_properties` overrides evaluate as documented.
- The browser SDK (`posthog-js`) runs the telemetry sink's config
  (`src/lib/telemetry.ts`): pageview (`history_change`) + pageleave
  capture, dead-click autocapture, and session recording — with the
  SDK's `$exception` autocapture OFF since #122 (it would send the raw
  exception message; errors travel only through the sanitized
  `$exception` path — the reporter emits that event name in the SDK's
  ErrorTracking shape minus the message, canonical in
  [`observability.md`](./observability.md)). The privacy review
  lives with the observability taxonomy ([`observability.md`](./observability.md)), not here.

## Environments: one project, one property

Preview and production share this single project (the free tier's
one-project limit). Separation is an event property, not a project
split:

- **Every event carries `app_environment`**: `preview` | `production`,
  registered as a super property by the telemetry sink from the
  `VITE_APP_ENV` build value (baked per environment by CI, like the
  Supabase vars; absent = local dev, which sends nothing anyway).
  Dashboards and weekly-review filters segment on it; preview traffic
  (Cloudflare Access-gated, ~1 user) never mixes into production tiles.
- **Flag configuration is shared across environments.** A rollout change
  applies to preview and production simultaneously — there is no
  per-environment flag config. The mitigation is procedural, from
  [`data-playbook.md`](../product/data-playbook.md)'s rollout ladder: target the
  maintainer's account first (canary — preview and prod both, but one
  user), watch guardrails on the `preview`-filtered tiles, then broaden.
  A flag change is a production change: treat it with the same review.
- Server-side evaluation context is identical on both environments:
  `distinct_id` = the Orbit user UUID of that environment's Supabase
  project (the same human has different UUIDs on preview and prod —
  exact-ID flag conditions must list both).

## Flag governance

**Who may change production flags:** the maintainer, and only through a
deliberate change — flag edits are reviewed like code. PostHog project
access is the maintainer's account alone; no service account can edit
flags. A flag change that alters user-visible behavior ships paired with
the PR that consumes it, never as a quiet dashboard edit.

**Required metadata** — every flag carries all of it, in BOTH places:
the typed registry (`src/lib/flags/registry.ts`, the source of truth)
and the PostHog flag's description (for dashboard visibility):

| Field    | Meaning                                                                                                                           |
| -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Purpose  | release / operational kill switch / permission / experiment                                                                       |
| Scope    | user or workspace (workspace rules: exact IDs, 100% rollout)                                                                      |
| Owner    | the responsible maintainer                                                                                                        |
| Expiry   | removal/review date; permanent flags say why (lifecycle table in [`data-playbook.md`](../product/data-playbook.md))               |
| Fallback | the exact value served when evaluation is missing/timed out/quota-limited/unknown — deny for permissions, existing UI for release |
| Rollback | the exact behavior the fallback restores and how to trigger it                                                                    |

**Rules:**

1. The registry is code. Adding a flag = a registry entry in the PR
   that consumes it + the PostHog flag created with the metadata above.
   A key rename is a migration. At 100%, the flag is done: remove the
   branch, delete/archive the flag, clean the registry.
2. The removal task is created at flag creation (an issue or the PR
   checklist item), per the lifecycle discipline.
3. PostHog flags we don't register are ignored (evaluation reads only
   registry keys); registered keys must exist in PostHog or they resolve
   to their declared fallback (with a bounded diagnostic in Workers Logs).
4. Permission flags fail closed and never replace server authorization
   or RLS ([ADR-17](../decisions/README.md)).
5. Never put PII in a flag — the distinct ID is the Orbit user UUID. The
   only name PostHog gets is the display name of somebody who said yes
   (ADR-0063). Flag conditions target UUIDs (`distinct_id`), never emails;
   the event property allowlist is the taxonomy.

## Current flags

The registry (`src/lib/flags/registry.ts`) is empty: playground access is
environment-gated (ADR-17's amendment), and a release flag registers only with
the PR that consumes it.

**Defaults for settings** are flags of their own kind, listed in
`src/lib/setting-defaults.ts`. They must be created in PostHog before they do
anything; until then the built-in value applies.

| Flag                      | Setting                          | Built in |
| ------------------------- | -------------------------------- | -------- |
| `default-agent-notices`   | Notifications about agents' work | on       |
| `default-priority-colors` | Colours on cards by priority     | off      |

How they work and how to run an experiment on one:
[`add-a-feature-flag.md`](../guides/add-a-feature-flag.md) → A default for a setting.

## The first-party ingest proxy

The browser SDK points at **our own origin** (`api_host` =
`window.location.origin` + the `/ingest` path prefix), and the worker's
middleware forwards ONLY the SDK's known endpoint families to
`POSTHOG_HOST` — event ingest (`e`), `batch`, `decide`, client flag
evaluation (`flags`), session recording (`s`), the v1 ingest API
(`i/v0`), `surveys`, `trackers`, the `/static/*` loader assets, and the
`/array/<token>/config` remote-config probe the array.js loader makes at
init (#318). The two asset families (`static`, `array`) forward to
PostHog's **assets host** (`us-assets.i.posthog.com`, derived from
`POSTHOG_HOST`), everything else to the ingestion host — the split
PostHog's own Cloudflare proxy guide encodes. The leg's matching sits on
the path AFTER the `/ingest` prefix: the SDK requests
`/ingest/static/...` and `/ingest/array/...`, so a bare `/static/` check
on the full pathname never fires (#318's 404s, fixed 2026-12).
Why: most ad blockers match `*.posthog.com` by default, so direct
delivery silently loses data; a same-domain path beats those lists
(not every list — generic `/ingest` patterns exist — but the big win is
first-party delivery).

The leg is deliberately not a dumb pipe, for two session-safety and
hygiene reasons:

- **Only Content-Type, User-Agent and the caller's address go upstream.**
  PostHog needs the last two to tell visitors without an id apart. The
  browser sends these requests with the app's own cookies (the Supabase
  session JWT among them) and auth headers; the proxy drops all of
  them, and strips any upstream `Set-Cookie` from the response —
  PostHog never reads our credentials nor writes cookies on our origin.
- **It is not a generic relay.** An unmatched `/ingest/*` path is a 404,
  and a best-effort per-isolate rate limit (600 req/min/IP) caps abusive
  clients; Cloudflare's edge remains the global backstop.

Cost: **$0 at our scale** — the Workers free tier allows 100k
requests/day, far above our traffic; even outgrowing it would mean the
$5/mo plan's 10M/mo. Cloudflare charges no egress bandwidth, so
forwarding is free. Server-side evaluation does NOT ride the proxy
(`POSTHOG_HOST` direct from the worker — servers have no blockers).

## Runtime wiring (where the values live)

The browser SDK runs with `cookieless_mode: 'on_reject'` and starts opted out
(`src/lib/telemetry.ts`, [ADR-0044](../decisions/0044-one-question-on-the-account.md)):
until someone says yes, events carry no cookie, no id and no
recording. After a yes, PostHog keeps an id in the browser, the visit is linked
to the Orbit user UUID, and recordings, heatmaps and web vitals run. The answer
is kept in `orbit:tracking`. Addresses are cut before they leave
(`src/lib/telemetry-urls.ts`): no search text and no invite links. The project's
cookieless setting must stay on, or the events before a yes are dropped.

The browser asks PostHog for no flags (`advanced_disable_feature_flags`): the server
resolves them, and those requests cannot be cleaned. A flag that must be read in
the browser needs that solved first.

| Variable                                 | Where                                                                                                                                                                        | Visibility                          |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `VITE_POSTHOG_KEY`                       | GitHub environment variable (`preview` and `production` — same value, one project)                                                                                           | public by design                    |
| `VITE_APP_ENV`                           | GitHub environment variable per deployment (`preview` / `production`) — the `app_environment` event property                                                                 | public                              |
| `POSTHOG_HOST`                           | `wrangler.jsonc` vars (both environments)                                                                                                                                    | public                              |
| `POSTHOG_KEY`                            | `wrangler secret put POSTHOG_KEY` (per env) — publishable value, kept out of the repo like the Supabase publishable key                                                      | public-by-design, repo-external     |
| `POSTHOG_ERASE_KEY`                      | `wrangler secret put POSTHOG_ERASE_KEY` (per env): a personal API key with the one scope `person:write`. Optional: without it, deleted accounts wait in `analytics_erasures` | **secret**                          |
| `POSTHOG_HOST`, `POSTHOG_KEY`, `APP_ENV` | Supabase function secrets per project (the MCP edge function's server-side capture)                                                                                          | key public-by-design, repo-external |

`VITE_POSTHOG_KEY` and `POSTHOG_KEY` hold the SAME project token and
MUST match — one is the build-baked copy for the browser SDK, the other
the worker secret for server-side evaluation. A mismatch shows up as
flags resolving to fallbacks on one side only.

Absent values are a supported state (local dev, PR builds): the client
SDK no-ops and flag evaluation resolves declared fallbacks — nothing
crashes, nothing calls PostHog. PR CI builds never need the values
(ADR-15 unchanged).

The MCP edge function captures `mcp_tool_call` server-side (the
taxonomy's agent row); its values live as Supabase function secrets per
project: `POSTHOG_HOST`, `POSTHOG_KEY`, and `APP_ENV` (`preview` /
`production` — the same split, server-side). Absent values skip the
capture; tool calls never fail or wait on telemetry beyond a 1s
timeout.

## Source maps + the server `$exception` mirror (card #122)

Error events are PostHog's `$exception` events in the SDK's
ErrorTracking shape minus the message (the sanitized reporter,
[`observability.md`](./observability.md) → errors): Error Tracking, its
alerts, and the replay trigger's exception-sessions group read the
standard stream. Two deploy-side legs complete the picture:

- **Source maps**: both deploy workflows run
  `hog error-tracking process ./dist/client` between build and wrangler
  deploy (the build emits `build.sourcemap` maps; hog injects the chunk
  metadata PostHog matches stacks against and uploads the maps). The
  upload is keyed to the same release label the events carry
  (`preview-rN` / `release-rN`). It is **gated on the maintainer's
  setup**: the `HOG_PERSONAL_API_KEY` secret (a personal API key with
  `error_tracking:write`) and the `POSTHOG_PROJECT_ID` var (the
  project's publishable id). Until both exist the step skips with a
  notice and stack traces stay minified — source-mapped stacks are
  explicitly NOT MET until then.
- **Server 5xx mirror**: every structured error line the worker's
  `serverLog` emits is mirrored to PostHog as a sanitized `$exception`
  event (`src/server/exceptions.ts`), with the request id — the
  `X-Request-Id` on the response and the id in the Workers Logs line —
  as the event's `error_id`. One handle finds both surfaces. It uses
  the existing `POSTHOG_HOST`/`POSTHOG_KEY` worker values; absent
  values skip the forward, and a failed forward is swallowed
  (telemetry never breaks a failing request). The MCP edge function's
  logger is NOT mirrored yet — its errors surface only in Supabase
  logs.

## Erasing a deleted account

A deleted account's id waits in `analytics_erasures` until the web server asked PostHog
to delete the person, their events and their recordings. PostHog does that in the
background, usually at the weekend. To switch it on, per environment:

1. In PostHog, create a personal API key with the one scope `person:write`, limited to
   this project.
2. `wrangler secret put POSTHOG_ERASE_KEY` (add `--env preview` for preview).

Until then the ids wait, and nothing is lost: the first run takes them all, 100 at a
time. To see how many wait: `select count(*) from analytics_erasures`.

## Opening another country

The flag `open-in-country` (boolean). Add a release condition on the person property
`country` equal to the two-letter code, such as `CA`, at 100%. It works within five
minutes. India, the United States and the United Kingdom are open without it and cannot
be closed from PostHog.
