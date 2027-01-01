# Security headers

**Type:** Standard
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-05
**Describes:** current
**Purpose:** Which security headers Orbit sends, their exact values, why, how the full CSP moves from report-only to enforced — and the abuse ceilings (created rows, requests) that cap what any caller can do.

## Where the headers come from

Two layers serve Orbit, and each needs its own copy (the split is
explained at the top of `public/_headers` and `src/middleware.ts`):

- **The Worker** renders every page and API route. The middleware
  `src/server/security-headers.ts` is first in the chain in
  `src/middleware.ts`, and it writes the headers onto `event.response`
  before `next()`. Tests: `src/server/security-headers.test.ts`.
- **The asset layer** serves static files (JS, CSS, fonts, icons, `sw.js`,
  `offline.html`) without running the Worker. The `/*` block in
  `public/_headers` gives them the baseline.

## Baseline: every response

| Header                      | Value                                 | Why                                                                                                                                                                                                                                        |
| --------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` | Two years of HTTPS-only. No `preload`: it is a one-way door (leaving the browser lists takes months), it commits the apex domain, not just this app, and `.dev` is already HSTS-preloaded at the TLD level, so today it would add nothing. |
| `X-Content-Type-Options`    | `nosniff`                             | Stops browsers from sniffing a response into a different type, for example user-uploaded content run as script.                                                                                                                            |
| `Referrer-Policy`           | `strict-origin-when-cross-origin`     | Sends only the origin to other sites, so board and workspace ids in paths never leak to embeds or link targets. `Avatar.tsx` still sets `no-referrer` per image for Google's image host.                                                   |

## Documents: pages only

The Worker skips these on `/api/*`, `/.well-known/*`, `/ingest/*` and
`/static/*`. Those paths return JSON, redirects or proxied bytes, and render
nothing a browser could frame. `public/_headers` also sets
`X-Frame-Options` for static files.

| Header                                | Value                                                          | Why                                                                                                                                                                                                                                                   |
| ------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `X-Frame-Options`                     | `DENY`                                                         | Clickjacking guard for browsers that ignore `frame-ancestors`. The page at risk is `/mcp/authorize`: one click on "Allow" mints an agent token.                                                                                                       |
| `Content-Security-Policy`             | `frame-ancestors 'none'; base-uri 'self'; object-src 'none'`   | The enforced minimum. Browsers ignore `frame-ancestors` in a report-only policy, so it has to be enforced. `base-uri` and `object-src` cannot break anything the app does.                                                                            |
| `Permissions-Policy`                  | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` | Turns off features Orbit never uses, for the page and every frame it embeds. Passkeys (`publickey-credentials-*`), `clipboard-write` and `fullscreen` (video embeds) keep their defaults. Notifications and push are not Permissions-Policy features. |
| `Content-Security-Policy-Report-Only` | the full policy below                                          | The real XSS backstop for markdown rendered through `innerHTML` (DOMPurify in `src/lib/markdown.ts`). It stays report-only until preview runs clean.                                                                                                  |
| `Reporting-Endpoints`                 | `csp="/api/csp-report"`                                        | Declares the endpoint the policy's `report-to` names (card #219). Browsers ignore `report-to` when this header is absent, so it rides with the report-only policy — document pages only.                                                              |

### The full policy (report-only)

Built per request by `reportOnlyCsp()` in `src/server/security-headers.ts`:

| Directive         | Sources                                                                | From                                                                                                                                                                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `default-src`     | `'self'`                                                               |                                                                                                                                                                                                                                                                                                              |
| `script-src`      | `'self' 'nonce-<per request>' 'sha256-<pre-paint script>'`             | The middleware sets `event.nonce = { script, style: false }`, which the framework puts on its hydration and streaming scripts and on the client entry. The hash covers the static pre-paint script in `src/lib/no-flash-script.ts`, computed from those exact bytes, so editing the script updates the hash. |
| `style-src`       | `'self' 'unsafe-inline'`                                               | Inline `style` attributes are everywhere: Solid style props, markdown images and embeds. A nonce can't cover attributes, and listing one would switch off `'unsafe-inline'`.                                                                                                                                 |
| `img-src`         | `'self' data: blob: https:`                                            | Markdown images can be any https URL. Avatars come from Supabase storage and the OAuth providers' image hosts.                                                                                                                                                                                               |
| `font-src`        | `'self'`                                                               | Inter is self-hosted (`/fonts/`).                                                                                                                                                                                                                                                                            |
| `connect-src`     | `'self' <SUPABASE_URL> wss://<supabase host>`                          | PostHog goes through the same-origin `/ingest` proxy. Supabase REST, auth, storage and realtime (over wss) are the only cross-origin calls. Taken from the `SUPABASE_URL` server env at request time.                                                                                                        |
| `frame-src`       | `https://www.youtube.com https://player.vimeo.com`                     | The video embeds `src/lib/markdown.ts` generates.                                                                                                                                                                                                                                                            |
| `worker-src`      | `'self'`                                                               | `/sw.js`.                                                                                                                                                                                                                                                                                                    |
| `manifest-src`    | `'self'`                                                               | `/manifest.webmanifest`.                                                                                                                                                                                                                                                                                     |
| `form-action`     | `'self' <SUPABASE_URL> https://accounts.google.com https://github.com` | Sign-in posts to our server action, which redirects to Supabase Auth and then to the provider. Browsers check `form-action` at every redirect (`src/server/auth-provider.ts`). `/mcp/authorize` navigates with `location.href`, which `form-action` doesn't govern.                                          |
| `frame-ancestors` | `'none'`                                                               | Also enforced (above).                                                                                                                                                                                                                                                                                       |
| `base-uri`        | `'self'`                                                               | Also enforced.                                                                                                                                                                                                                                                                                               |
| `object-src`      | `'none'`                                                               | Also enforced.                                                                                                                                                                                                                                                                                               |
| `report-uri`      | `/api/csp-report`                                                      | Violation reports (card #219): the public Worker route that logs them. The legacy channel — Firefox and Safari POST here.                                                                                                                                                                                    |
| `report-to`       | `csp`                                                                  | The Reporting-API channel Chrome prefers; `csp` is the endpoint name the `Reporting-Endpoints` header declares. Chrome may deliver on both channels, so one violation can log twice.                                                                                                                         |

## CSP rollout plan

1. **Report-only on preview** (now). Violations POST to
   `/api/csp-report` (both channels, see below) and land in Workers Logs
   as one `csp_violation` line each: level, the violated directive, the
   blocked origin or keyword, and the document's route pattern —
   nothing else. Walk the app on preview with DevTools open too (some
   violations only surface there): sign-in (Google and GitHub), a board
   with markdown images and video embeds, avatar upload, realtime
   presence, push opt-in, `/mcp/authorize`.
2. **Fix the violations**, either in the policy or in the code that
   caused them. Each fix changes `reportOnlyCsp()` and its test together.
3. **Enforce** in a follow-up. Move the full policy into
   `Content-Security-Policy`, delete the minimal one, then watch preview
   before promoting it. The reporting endpoint already exists (below),
   so rare paths stay visible after the switch.

### Violation reports (card #219)

`src/routes/api/csp-report.ts` is the sink both channels name. It is
public and unauthenticated — the browser, not the app, is the client —
so it treats every request as hostile:

- **204 for everything, throw for nothing.** A report it cannot use is
  dropped silently; an error status would only add a log line per
  malformed POST.
- **Only the two report content types are parsed** —
  `application/csp-report` (the legacy object Firefox/Safari send) and
  `application/reports+json` (Chrome's Reporting-API array). Anything
  else is not read.
- **Caps:** at most 16 KB of a body is even read (a real report is
  ~1 KB), 3 entries log per request, and 30 lines per minute per
  isolate (isolate memory is private, so that is a flood cap and a
  sampler for systemic violations — Cloudflare's DDoS layer is the
  global backstop).
- **The log line is a fixed allow-list:** the violated directive, the
  blocked origin (or CSP keyword like `inline`, `eval`, `data:`), and
  the document's route pattern through `routeNameOf()`
  (`src/lib/route-name.ts`). Query strings, fragments, full URLs,
  script samples, the user agent and headers are dropped unread —
  report URLs carry tokens and IDs, and the route pattern never does.

Tests: `src/routes/api/csp-report.test.ts` (the caps, the allow-list,
the never-throw contract) and `src/server/security-headers.test.ts`
(the headers that point here).

Changing any header means updating the middleware, its test, and this
document in the same PR.

## Database write contract

Notifications are written by database functions only (`0113`, card
#223): `authenticated` and `anon` hold no `INSERT` on the table.
Every writer is `SECURITY DEFINER` with a fixed `search_path`, pins the actor to
`auth.uid()`, and derives the recipients, the click target and the
excerpt from the row that caused the note — a comment, a board
message, a card description, the card's assignees, an access ask, an
access grant. What each writer may deliver, and the tests that pin it,
are listed in
[notifications-and-push.md](../product/features/notifications-and-push.md).

## Private talk

`channel_access_of` alone decides who may read, write or manage a
conversation, and the row rules on messages, files and channels ask it.
It refuses agents, and everybody who is not in a direct message or private
channel, workspace owners included
([ADR-0054](../decisions/0054-private-talk-is-closed-in-one-place.md)).
A function that reads messages as `SECURITY DEFINER` skips those rules, so
it must ask `channel_access_of` itself or read only messages with a board.

## Creation limits (card #116)

Orbit caps how many rows one person can create per window — web and
MCP counted together, per acting person. The enforcement is in the
database (`0118`), because every write path ends at the same table:
the web server functions (`supabase.rpc` under the caller's JWT), the
MCP per-op functions (`mcp_exec` impersonates the PAT user), and a
direct PostgREST insert wherever an RLS insert policy allows one. An
`AFTER INSERT` trigger per limited table calls one accounting helper
(`public.rate_limit_take`) that upserts a row into
`public.rate_limit_counters` — the row lock makes concurrent creates
serialise, so no increment is lost and the over-limit create raises
the catalogue's `RATE_LIMITED` (with a `retry_after_ms` in the DETAIL
that the retry machinery floors its backoff at — see
[errors.md](errors.md#the-sql-contract)). `AFTER` (not `BEFORE`) is
the load-bearing half: an `ON CONFLICT DO NOTHING` replay never fires
it, so idempotent retries are neither counted nor refused.

| Action                  | Ceiling                    | Counted per                   |
| ----------------------- | -------------------------- | ----------------------------- |
| Creating workspaces     | 3 per hour                 | person                        |
| Creating boards         | 5 per minute, 30 per day   | person                        |
| Creating teams          | 5 per minute               | person                        |
| Creating lists          | 20 per minute              | person                        |
| Creating tags           | 20 per minute              | person                        |
| Creating cards          | 60 per minute              | person                        |
| Creating comments       | 60 per minute              | person                        |
| Creating board messages | 60 per minute              | person                        |
| Channels and DMs opened | 10 per minute, 200 per day | person                        |
| Sending invites         | 10 per minute              | person                        |
| Sending invites         | 50 per day                 | workspace (everyone together) |

What never counts, each by construction and pinned in
[`31_rate_limits.test.sql`](../../supabase/tests/31_rate_limits.test.sql):

- **Nobody acting** — seed loads, migrations and service-role
  maintenance have no `auth.uid()`, so they have no person to count.
  Account and board purges run as the caller but only ever `DELETE`
  (their one insert lands in `notifications`, which is not limited),
  so no purge path can trip a limit.
- **System side effects** — a new board's three default lists and the
  mention backlinks (`log_board_mentions`) are rows the person never
  asked for; those insert sites set the transaction-local
  `orbit.rate_exempt` flag (the `orbit.purge` / `orbit.agent`
  pattern) and the trigger skips them.
- **Idempotent replays** — a retried create with the same `client_op`
  (offline queue replay, a lost ACK) and a re-invite upsert resolve as
  no-ops before an `AFTER INSERT` trigger can fire.

### Changing a ceiling

The ceilings live in `public.rate_limits` (migration `0118` seeds the
table above). The table has RLS enabled, no policies, and no
privileges for `anon`, `authenticated` or `service_role` — a
signed-in person cannot read or change a ceiling on any project. Only
the schema owner can: a migration, a maintainer's SQL console, or the
local seed.

**Local and CI relax the limits on purpose.** The e2e and perf
journeys and the pgTAP suites create many rows quickly as the same
person, which a hosted project must refuse. `supabase/seed.sql` (which
the deploy workflows never apply — deploys push migrations without
`--include-seed`) ends with
`update public.rate_limits set max_count = 1000000;`, so every
`supabase db reset` stack is relaxed while every hosted project keeps
the real ceilings. The one suite that tests the real numbers
(`31_rate_limits.test.sql`) pins them inside its own transaction and
rolls back to the relaxed values afterwards.

## Request limits (card #116)

The creation ceilings above count rows a signed-in person writes. The
limits below count **requests**, and the subject is not a person: a
sign-in email is sent to a visitor with no session, the OAuth
registration and token exchanges run before any credential exists, and
a tool call is made by a connection. No insert trigger can see those,
so the entry point that owns each request calls one accounting helper —
`public.rate_limit_take_keyed` (`0120`) — before doing the work, and
refuses when it answers with a wait. The helper upserts into
`public.rate_limit_keyed_counters`, the same epoch-bucket row-lock
mechanism `0118` uses, so concurrent requests serialise and no
increment is lost.

| Request                                | Ceiling                      | Counted per |
| -------------------------------------- | ---------------------------- | ----------- |
| Sign-in email (magic link)             | 5 per minute                 | caller      |
| MCP OAuth client registration          | 5 per minute                 | caller      |
| MCP OAuth token exchange               | 10 per minute                | caller      |
| MCP tool calls                         | 120 per minute               | connection  |
| Web page opened for a preview (`0180`) | 60 per minute, 1,000 per day | person      |
| Web page opened for a preview (`0180`) | 5,000 per day                | everybody   |

**Where each one is enforced** — the layer that cannot be skipped:

- **Sign-in email** — the `signIn` server action
  (`src/lib/auth.ts`) checks before the email is sent. The action runs
  on the Worker, which every sign-in request must cross.
- **Client registration and token exchange** — the MCP edge function
  (`supabase/functions/mcp/http.ts`), which both entry points reach:
  the advertised app origin (`<app>/api/mcp`) proxied through the
  Worker, and the direct Supabase function URL.
- **Tool calls** — the edge function again, after the PAT is looked up
  and keyed by the connection's `api_tokens` row: one token's burst
  spends its own budget alone.

**The caller key.** The per-caller limits key on the client's
platform-set address (`cf-connecting-ip` on the Worker, the
platform-appended `X-Forwarded-For` hop at the edge), **hashed with
SHA-256 before anything is stored** — the counters hold digests, never
addresses. Because the Worker's proxied fetches arrive at the edge from
a Cloudflare egress address, the proxy (`src/server/mcp-proxy.ts`)
forwards the caller's platform-set address together with an HMAC of it
under the project's secret key — the one value only the Worker and the
edge function hold. The edge re-verifies before keying on it, so one
caller has one budget whichever entry point they use, and a header the
edge cannot verify is never a key.

**Failure behaviour.** If the accounting call itself fails, the request
is allowed: the work that follows — the sign-in email, the token
exchange's database reads, a tool call's `mcp_exec` — needs the same
database moments later, so an unreachable counter already means the
request cannot complete; refusing would only add an outage of these
endpoints to the database's own. The in-memory token buckets at the
edge (`ratelimit.ts`) stay in front as a per-isolate throttle.

**Refusal shapes.** Every refusal is HTTP 429 with a `Retry-After`
(seconds): OAuth clients get `error: "slow_down"`, MCP clients get the
JSON-RPC error with the `ORB_RATE_LIMITED` handle the transport
already carries, and the sign-in form shows the same friendly text it
shows when Auth itself throttles. Over-limit takes keep their increment
— the windows are fixed buckets, so a counted refusal never extends its
own wait.

**Who may call the helper.** `service_role` only — the web server's
administrative client and the edge function. `anon` and `authenticated`
hold no execute and no privileges on the counters, so no caller can
spend a budget that is not their own. The ceilings live in the same
`public.rate_limits` table as the creation limits (the local/CI seed
relaxes them identically), and the real numbers are pinned in
[`33_rate_limits_edge.test.sql`](../../supabase/tests/33_rate_limits_edge.test.sql).
