# Observability

**Type:** Reference  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last reviewed:** 2026-12-04  
**Last verified:** 2026-12-31  
**Describes:** current  
**Review trigger:** event taxonomy or free-tier budget changes  
**Purpose:** What we measure, where it goes, and the free-tier budget.

What we measure, where it goes, and what it costs: **$0**. The stack is
locked in [ADR-8](../decisions/README.md); this is the operating manual — the event
taxonomy, the instrumentation rules, and the dashboards that read them.
Companion: [`performance-rules.md`](../standards/performance-rules.md) (the perf marks
feed the sink described here).

**This doc is the system-telemetry layer** — is the machine healthy. The
behavioral layer (what humans do, how it becomes a decision) lives in
[`data-playbook.md`](../product/data-playbook.md): the behavior event taxonomy,
journeys, feedback, experiments at our scale, and the weekly/monthly/
quarterly decision cadence. Read both before adding any event.

## The stack

| Tool                         | What it gives us                                                                                                                                            | Free tier                                                                                                                | Cost control                                                                                                                                                                                                 |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PostHog Cloud                | product analytics, feature flags, experiments, session replay, exceptions                                                                                   | Free monthly allowances; feature flags include 1M requests. Group Analytics is paid and excluded by the $0 rule.         | Stay within free limits; lean taxonomy, sampled replays                                                                                                                                                      |
| Workers Logs                 | server-side log lines from the leveled logger (`src/lib/logger.ts`, card #140): `[perf]` slow reads, push and event-log failures — all JSON, all warn/error | 0.5 GB/day ingestion, 7-day retention (the 2026-12-01 observability pricing; verified in [`capacity.md`](./capacity.md)) | the escape hatch is Axiom Personal (500GB/mo) if retention ever matters; the per-snapshot fold/resync traces are debug — dev/test only, compiled out of production, so a chatty path never spends the budget |
| `perf.ts` marks              | client-side p50/p95 per open path (the `?perf=1` panel)                                                                                                     | free (ours)                                                                                                              | a batched sink → PostHog counters, not one event per mark                                                                                                                                                    |
| `Server-Timing`              | per server function: auth/db/total ms + the Supabase round-trip count (`src/server/server-timing.ts`)                                                       | free (a response header — devtools and the perf journey read it; nothing is sent per request)                            | timings + a count only, by URL-prefix classification — no SQL, ids or paths                                                                                                                                  |
| `serverLog` + `X-Request-Id` | server 5xx lines: level, request id, route pattern, error code (`src/server/logger.ts`, card #122)                                                          | Workers Logs free tier (0.5 GB/day ingestion, 7-day retention)                                                           | structured JSON, the error ID echoed on the response — the raw error message never reaches the line (card text can ride in it); frame-only stacks                                                            |
| `mcpLog` + `X-Request-Id`    | the MCP edge function's 5xx lines: level, request id, tool name, catalogue code (`supabase/functions/mcp/logger.ts`, card #122)                             | Supabase edge-function logs (platform-included)                                                                          | structured JSON, the request id echoed on the response — the ORB_ handle only, never the DB error's DETAIL text (it carries user content) or any tool arg                                                    |

**Logs and traces.** Every web request and every MCP request also sends one
log line and one trace to PostHog (OpenTelemetry over HTTP, `/i/v1/logs` and
`/i/v1/traces`; the shape is `supabase/functions/mcp/otlp.ts`, used by
`src/server/telemetry.ts` and the MCP function's `telemetry.ts`). The services
are `orbit-web` and `orbit-mcp`. A trace holds the request, its Supabase round
trips, and, for an agent's call through the app, the MCP function's own part.
Both carry `request_id`, the same id as `X-Request-Id` and the `$exception`
event. They hold names, codes, timings, counts and the country, never a path
with ids, an argument, an answer or an error's text. The telemetry proxy, the
health check and the shell are not recorded, and callers without a valid token
are recorded a few times a minute at most.

Local dev sends nothing (`import.meta.env.DEV` guard on the sink); the
PostHog key is `VITE_`-prefixed — public by design. The project's
configuration record — free-tier allowances, the one-project/one-property
environment split, and flag governance — is [`posthog.md`](./posthog.md).

The vendor-side numbers in this doc (PostHog's free-tier allowances,
Workers Logs' retention, Axiom's Personal-tier allowance) are recorded
from the providers' plans and project settings, not from this repo: the
2026-12-05 verification pass checked every claim against the code,
workflows, and scripts, and could not re-check vendor limits or live
project settings — treat those as last-verified where their canonical
doc says so ([`posthog.md`](./posthog.md), verified live 2026-12-03).
The vendor limit pages themselves were re-verified 2026-12-05 in
[`capacity.md`](./capacity.md) (card #141), which is now the canonical
record for every free-tier ceiling, including Workers Logs'.

## The event taxonomy

One rule first: **an event that answers no question is deleted.** Every
event below answers a question we have already needed to answer by reading
code. Names are `snake_case`, no PII — user/workspace identities are the
existing UUIDs, never emails or display names.

| Event                                                                                  | Properties                                                                                                                                                                                                                                                                                                                                                                        | Answers                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page_open`                                                                            | `route`, `authed`, `warm`, `p50_ms`, `p95_ms`, `count` — one event per (open-mark label, minute bucket, warm/cold side)                                                                                                                                                                                                                                                           | is the redesign faster; where do users go                                                                                                                                                                                                                                                                                                                |
| `panel_open`                                                                           | `panel`, `authed`, `warm`, `p50_ms`, `p95_ms`, `count` — same bucketing and split                                                                                                                                                                                                                                                                                                 | the budgets table's reality check, warm vs cold — a cold p95 inside the ≤1.5s budget with a warm p95 outside the ≤100ms one means the cache, not the fetch, is the problem                                                                                                                                                                               |
| `mutation_echo`                                                                        | `op_kind`, `ms`, `ok`, `remote` (author's own op vs a received provisional)                                                                                                                                                                                                                                                                                                       | is the outbox meeting its budgets — the author's echo retirement, and (with `remote: true`) the receiver's provisional→echo, which is the ≤500ms cross-viewer budget in [`performance.md`](../architecture/performance.md)                                                                                                                               |
| `op_failed`                                                                            | `op_kind`, `error_code` (catalogue code or null) — never the summary or the message: both carry user text                                                                                                                                                                                                                                                                         | which write kinds actually fail, and with which catalogue codes — the retry/tray UX's reality check (#121)                                                                                                                                                                                                                                               |
| `sync_resync`                                                                          | `trigger` (`access` \| `board-delete` \| `vocabulary` \| `periodic`), `ms`                                                                                                                                                                                                                                                                                                        | resyncs should be rare — a spike means a one-row change is falling off the fold (the canonical test, caught in prod)                                                                                                                                                                                                                                     |
| `sync_ingest_malformed`                                                                | `shape` (`null` \| `no_board` \| `no_cards`)                                                                                                                                                                                                                                                                                                                                      | the #231 lesson: a snapshot shape the server never sends once threw inside the engine's merge effect and halted the page silently — the boundary now skips and reports it, so even one event is a wire or hydration bug to fix                                                                                                                           |
| `$exception` (boundaries)                                                              | PostHog's exception shape, message-free: `$exception_list` (one entry — `type` = sanitized name, `mechanism` {handled: true, 'generic'}, `stacktrace.frames` from the sanitized stack), `$exception_level: 'error'`, plus `panel`, `route`, `code`, `error_id`, `release` — one per error a boundary catches (cards #118/#122), deduped per (panel, route, name, code) within 5 s | which surfaces actually fail in the wild, in Error Tracking's native format — the `error_id` is the handle the user can report (it matches the ID the boundary shows), and `code` is the catalogue handle; the message, titles and emails never travel (`src/lib/errors/report.ts` is the reporting path; `src/lib/errors/sanitize.ts` is the sanitiser) |
| `$exception` (unhandled)                                                               | Same shape with `mechanism` {handled: false, 'onerror' \| 'onunhandledrejection'} and `source` (`window` \| `rejection`) instead of `panel`, plus `route`, `code`, `error_id`, `release` — the errors NO boundary caught (card #122), same dedupe + per-load cap                                                                                                                  | the unhandled half of client failures: a crash the boundaries never saw, with the same no-content allowlist — the SDK's `$exception` autocapture stays OFF because it sends the raw exception message; these events are hand-built in the SDK's ErrorTracking shape minus the message                                                                    |
| `dashboard_empty_shown`                                                                | —                                                                                                                                                                                                                                                                                                                                                                                 | the dashboard's "no boards in this workspace" painted — the create-first-board activation moment; the render gate (held by J0's journeys) keeps "still loading" from ever reading as "no boards"                                                                                                                                                         |
| `install_choice`                                                                       | `accepted`, `dismissed`                                                                                                                                                                                                                                                                                                                                                           | Somebody answers the card that offers to install Orbit                                                                                                                                                                                                                                                                                                   |
| `cache_hit` / `cache_miss`                                                             | `entity_type`, `count` — **aggregated**: one counter per (type, hit/miss, minute), never per read                                                                                                                                                                                                                                                                                 | did the cache layer earn its complexity                                                                                                                                                                                                                                                                                                                  |
| `mcp_tool_call`                                                                        | `tool`, `op`, `workspace_id`, `ms`, `lookup_ms`, `region`, `ok`, `rows` — captured in the MCP edge function; `lookup_ms` is the call's smallest query: slow together with `ms`, the whole database was slow, not the tool                                                                                                                                                         | what agents actually do; which ops earn their surface                                                                                                                                                                                                                                                                                                    |
| `$mcp_tool_call`                                                                       | PostHog's MCP Analytics event: `$mcp_tool_name`, `$mcp_duration_ms`, `$mcp_is_error`, and on a failure `$mcp_error_type` and the catalogue code; plus the client, `op`, `rows`, `connection_id`, `workspace_id`, `request_id`, `region`                                                                                                                                           | every call of a real tool, refusals included: which tools agents fail at, and why. `mcp_tool_call` stays beside it for the saved dashboards and only counts calls that reached the database                                                                                                                                                              |
| `$mcp_initialize`, `$mcp_tools_list`, `$mcp_resource_read`, `$mcp_unknown_tool`        | The same client and connection properties                                                                                                                                                                                                                                                                                                                                         | which AI apps connect, and which tools agents expect that do not exist                                                                                                                                                                                                                                                                                   |
| `$pageview` / `$pageleave`, `$autocapture`, `$web_vitals`, `$dead_click`, `$rageclick` | PostHog's own, with text and attributes masked                                                                                                                                                                                                                                                                                                                                    | where people go, how fast it feels and where they click in vain                                                                                                                                                                                                                                                                                          |
| `client_log`                                                                           | `level`, `scope`, `reason`, codes; at most 20 per page load                                                                                                                                                                                                                                                                                                                       | what the browser caught and lived with                                                                                                                                                                                                                                                                                                                   |
| `realtime_health`                                                                      | `joins`, `updates`, `snapshots`, `bytes`, `unreadable`, `join_p50_ms`, `join_max_ms`, `apply_p50_ms`, `apply_max_ms`; every 5 minutes when something happened                                                                                                                                                                                                                     | are live updates arriving, and how fast                                                                                                                                                                                                                                                                                                                  |
| `sign_in_requested`                                                                    | `method` (email, google, github), `form` (sign_in, create), `invited`. Web server, no person                                                                                                                                                                                                                                                                                      |
| `signed_in`                                                                            | `method`, `first_time`. Web server, no person                                                                                                                                                                                                                                                                                                                                     |
| `signed_in_with_passkey`                                                               | `how` (button, autofill)                                                                                                                                                                                                                                                                                                                                                          |
| `welcome_done`                                                                         | `first`, `seconds`, `invited`                                                                                                                                                                                                                                                                                                                                                     |
| `tracking_answered`                                                                    | `answer` (yes, no), `place` (welcome, again, settings, visitor)                                                                                                                                                                                                                                                                                                                   |
| `country_blocked`                                                                      | `country`, `route`. Web server, people only                                                                                                                                                                                                                                                                                                                                       |
| `country_wanted`                                                                       | `country`. A visitor pressed the button on the closed page. Web server                                                                                                                                                                                                                                                                                                            |
| `server_call`                                                                          | `route`, `server_function`, `method`, `status`, `ok`, `code`, `ms`, `auth_ms`, `db_ms`, `round_trips`, `slow`, `weight`, `request_id`, `trace_id`                                                                                                                                                                                                                                 | which server functions are slow or fail; **add up `weight`, never count events** (every failed or slow call, 1 in 10 of the rest)                                                                                                                                                                                                                        |
| `server_log`                                                                           | `level`, `scope`, `reason`, codes                                                                                                                                                                                                                                                                                                                                                 | warnings and errors the server caught                                                                                                                                                                                                                                                                                                                    |
| `push_sent`                                                                            | `people`, `silenced`, `devices`, `taken`, `gone`, `refused`, `statuses`                                                                                                                                                                                                                                                                                                           | do phone notifications arrive                                                                                                                                                                                                                                                                                                                            |
| `email_sent`                                                                           | `kind`, `ok`, `status`                                                                                                                                                                                                                                                                                                                                                            | do emails leave                                                                                                                                                                                                                                                                                                                                          |
| `system_snapshot`                                                                      | `total_*`, `day_*` (last 24 hours), `db_*`, `changes_by_kind`; once an hour while Orbit is in use                                                                                                                                                                                                                                                                                 | how much there is, how many are active, how full the database is                                                                                                                                                                                                                                                                                         |
| `db_table_size`, `db_job`, `db_query`                                                  | `name` or `target`, sizes, runs, failures, timings; with each snapshot                                                                                                                                                                                                                                                                                                            | which tables, jobs and queries cost the most                                                                                                                                                                                                                                                                                                             |
| `workspace_snapshot`                                                                   | `age_days`, `people`, `boards`, `cards_open`, `changes_people`, `changes_agents`, `people_active`; once a day, **without the workspace's id**                                                                                                                                                                                                                                     | how workspaces of different ages and sizes are used                                                                                                                                                                                                                                                                                                      |
| `mcp_connect_step`                                                                     | `step`, `ok`, `code`, `status`, `ms`                                                                                                                                                                                                                                                                                                                                              | where connecting an agent goes wrong                                                                                                                                                                                                                                                                                                                     |
| `mcp_refused`, `mcp_unknown_method`                                                    | `code`, `status`; `method`                                                                                                                                                                                                                                                                                                                                                        | who is turned away, and what agents ask for that we lack                                                                                                                                                                                                                                                                                                 |
| `deployed`                                                                             | `release`, `commit`, `worker`, `functions`, `migrations`; from the deploy workflows                                                                                                                                                                                                                                                                                               | what changed just before a number moved                                                                                                                                                                                                                                                                                                                  |

Every client-sink event also carries the `app_environment` and
`release` super properties (`preview` \| `production` — the
one-project split, [`posthog.md`](./posthog.md); `preview-rN` \|
`release-rN` — the deploy's
tag, baked in at build time so a p95 shift can be attributed to a deploy;
null on local dev, which sends nothing) and the SDK's automatic
properties (`$current_url`, `$device_id`, …). Events from the
web server and the MCP function are POSTed to the capture API, so they
carry `app_environment` and their own properties but no SDK automatic
ones. The behavior layer's stable
core (`card_created`, `card_completed`, `chat_message_sent`,
`teammate_invited`) landed with the sink; the #225 drift close added
`board_created`, `card_moved`, `tag_applied`, `notification_clicked`
and `invite_accepted`; `comment_created`, `file_added`, `file_opened`,
`link_opened`, `link_copied` and `menu_used` cover replies, files, links
and the right-click menu; the rest of its taxonomy
([data-playbook.md](../product/data-playbook.md)'s table) follows the
redesigned surfaces, one PR behind them.

The sink is `src/lib/telemetry.ts`: local dev sends nothing
(`import.meta.env.DEV`), high-frequency paths (marks, cache reads)
aggregate minute buckets, and behavior events fire at echo retirement —
a failed or provisional action never happened. Property schemas live in
the capture functions; a new property needs a line in this table (or the
behavior table in [`data-playbook.md`](../product/data-playbook.md)).

**Errors are reported, never streamed** (card #122): the one path from a
thrown value to an event is `src/lib/errors/report.ts` — error `name`,
catalogue `code`, route pattern, `error_id`, `release` (the deploy tag
CI bakes as `VITE_RELEASE`, or `dev` for a build without one — errors
need the label even off the tagged builds), and a `stack` reduced to
frame lines with no query strings and no email-shaped text. The raw
message never travels on any leg: it is the one field that freely
carries card titles and emails. The SDK's `$exception` autocapture is
therefore OFF (its events would carry the raw message); the client
error events are `$exception` events built by hand in the SDK's
ErrorTracking shape MINUS the message — boundary catches with `panel`
and the handled mechanism, unhandled window errors/rejections with
`source` and the onerror/onunhandledrejection mechanism — so Error
Tracking, its alerts and the replay trigger read the standard stream
without reading user content. Volume is bounded twice: repeats of the
same (source, panel, route, name, code) inside 5 s dedupe to one event
(a render loop cannot burn the allowance), and a per-load cap of 20
drops everything after it. On the server, 5xx paths log one structured
JSON line (`serverLog` in `src/server/logger.ts`: level, request id,
route pattern, error code, sanitized name/stack) and the request id
rides the response as `X-Request-Id` — the error ID a user report and
the Workers Logs line share. That same error line is mirrored to
PostHog as a sanitized `$exception` event (`src/server/exceptions.ts`)
whose `error_id`/`request_id` IS that request id — one handle finds
the log line and the event. The MCP edge function has the same mirror
(`mcpLog` in `supabase/functions/mcp/logger.ts`): every unhandled
throw and every `mcp_exec` failure logs one JSON line — level, request
id, tool name, catalogue code — and the id rides the response as
`X-Request-Id`, so an agent operator's report finds the exact line. A
clean `ok: false` from a tool is a normal domain outcome, counted by
the `mcp_tool_call` event, not a failure log.

Per-phase additions land with the phase (the same PR that adds the path
adds its event — the observability mirror of performance-rules 12).

### Whose event is it

The [privacy policy](https://orbit.tejusgupta.dev/privacy) decides what may be
kept with whom, so check it before adding an id:

- **The account's answer decides** ([ADR-0044](../decisions/0044-one-question-on-the-account.md),
  [the feature](../product/features/welcome-and-consent.md)). Without a yes nothing kept
  for a year names a person.
- **Browser events** carry the person only after a yes.
- **MCP events** carry the connection and workspace. After a yes also the account, the
  board, the card and the names of the options used (`options`).
- **`server_call`** carries the account and workspace after a yes, and otherwise comes
  from `orbit-server`, like `server_log`, `push_sent` and the snapshots, which never
  name anybody.
- For one request, take its
  `request_id` or `trace_id` to the logs and traces, which hold the account id
  and are gone after 14 days.

## Feature flags and experiments

- **Flags gate redesign surfaces** (L5 rule 5): new UI ships dark behind a
  typed Orbit flag; the existing surface is its release fallback. The
  runtime, SSR, kill-switch, and internal-playground contract is in
  [`feature-flags-and-ui-playground.md`](../standards/feature-flags-and-ui-playground.md).
- **Experiments need one primary metric, declared up front** — a
  `panel_open` p95, a `mutation_echo` p95, or a `page_open` retention
  shape. An experiment with no metric is a flag, not an experiment.
- **At our traffic, ship-and-observe beats A/B** — the sample-size math
  makes a true test take years, and underpowered tests manufacture fake
  winners. The holdout pattern (5–10% kept on the old surface) is the
  only causal comparison we can afford. Full reasoning and the flag
  lifecycle rules: [`data-playbook.md`](../product/data-playbook.md).
- Experiments run on preview before prod (the same review the code gets).
- Flag requests are metered: client SDK reads are cached, but initialization,
  identity/property changes, explicit reloads, and server-side remote
  evaluations can call `/flags`. Do not poll in a loop or fork flags per
  entity. Keep the project on its no-card Free tier, measure request volume,
  and ensure quota exhaustion follows safe fallbacks; see
  [`feature-flags-and-ui-playground.md`](../standards/feature-flags-and-ui-playground.md).

## Where to look

Start at **Orbit today**. Always filter on `app_environment`: preview and
production share the project.

| Question                                  | Look at                                                                                                        |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Is anything wrong right now?              | Dashboard _Orbit today_                                                                                        |
| What do agents do, and why do calls fail? | Dashboard _Agents_                                                                                             |
| What is slow or full on our side?         | Dashboard _Server and database_                                                                                |
| Which features and settings get used?     | Dashboard _What people do_                                                                                     |
| Do saves and live updates work?           | Dashboard _Sync health_, and `realtime_health`                                                                 |
| How fast do pages open?                   | Dashboard _Pre-redesign baseline_                                                                              |
| Someone sent an error id                  | Logs, search `request_id`; its `trace_id` opens the trace, and the `$exception` with the same id has the stack |
| What did that person see?                 | The session recording linked from the log or the error, if they allowed it                                     |
| Did a release cause it?                   | `deployed` next to the number, or break it down by `release`                                                   |
| Anything else                             | SQL over `events`; the tables above are the names                                                              |

A chart that adds up `server_call` uses `weight`. To get percentiles right,
repeat each event `weight` times:
`arrayJoin(range(0, toInt(properties.weight)))`.

## Dashboards

Built in the PostHog project with the sink's events (tiles populate as
data flows; preview vs prod reads the `app_environment` filter). The
tile definitions below are the spec this verification pass checked for
self-consistency with the taxonomy — whether each tile exists as
described in the live project is dashboard state, not repo state, and
is not verified here:

1. **Pre-redesign baseline** — `page_open`/`panel_open` p50/p95 by route
   and panel vs. the budgets table in [`performance.md`](../architecture/performance.md):
   the frozen "before" every redesign result compares against. With the
   warm/cold split (#125), this is four tiles per event kind — one per
   (route, warm) — so each budget reads its own column, plus a
   by-`release` trend to attribute a shift to a deploy:

   | Tile             | Insight definition (PostHog)                                                                                           | Budget           |
   | ---------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------- |
   | Cold page opens  | Trends, event `page_open`, aggregation **average of `p95_ms`**, breakdown `route`, filter `warm = false`, last 30 days | ≤ 1.5 s p95      |
   | Warm page opens  | same, filter `warm = true`                                                                                             | ≤ 100 ms         |
   | Cold panel opens | Trends, event `panel_open`, aggregation average of `p95_ms`, breakdown `panel`, filter `warm = false`                  | ≤ 1.5 s p95      |
   | Warm panel opens | same, filter `warm = true`                                                                                             | ≤ 100 ms         |
   | Per-deploy shift | Trends, event `page_open` + `panel_open`, aggregation average of `p95_ms`, breakdown `release`                         | trend, no budget |

   The minute-bucketed p95s make "average of `p95_ms`" a conservative
   daily read (a single bad minute pulls it up, a good one cannot hide
   it). When an exact number is needed, the same question in HogQL
   (`SQL` insight, pin `app_environment = preview` while the baseline
   collects):

   ```sql
   -- The day's worst minute bucket per route, cold opens, last 7 days.
   SELECT
     date_trunc('day', timestamp) AS day,
     properties.route           AS route,
     max(properties.p95_ms)     AS worst_minute_p95_ms,
     sum(properties.count)      AS opens
   FROM events
   WHERE event = 'page_open'
     AND properties.warm = false
     AND timestamp >= now() - INTERVAL 7 DAY
   GROUP BY day, route
   ORDER BY day, route
   ```

2. **Sync health**: `mutation_echo` p95, `sync_resync` count by trigger —
   this is the "is the architecture holding" dashboard (fold stats join
   when `fold_applied` lands).
3. **Adoption**: the North Star inputs — `card_created`,
   `card_completed`, `chat_message_sent`, `teammate_invited`, plus
   `mcp_tool_call` by tool (what to build next).
4. **Errors**: the `$exception` stream trend by route and code
   (breakdown: `panel`/`source`, then `code`), with the
   exception-adjacent replays (masked) as the "why" layer — the events
   are sanitized (no message), so the standard Error Tracking stream is
   safe to read.
5. **Cost**: flag-evaluation requests against the 1M allowance
   (PostHog's flag usage view), events/mo against the cap, replays
   against 5K.

6. **Orbit today, Agents, Server and database, What people do** (31 Dec):
   the four to open first, described under "Where to look".

The weekly decision ritual reads one dashboard (the adoption one) plus
sync health — the cadence and the questions each tile answers are in
[`data-playbook.md`](../product/data-playbook.md).

## Alerts

Two alert definitions, both configured **in the PostHog project**
(maintainer-delegated to the agent, 5 Dec — insight-based alerts with
email subscriptions) — the repo
owns the taxonomy and the thresholds below, not the live alert config:

1. **Client error volume** — Trends, event `$exception`,
   breakdown `name` + `code` (the two surfaces separate on `panel` vs
   `source`). **Threshold: ≥ 10 events of the same
   (name, code) in 24 hours.** Absolute counts, not rates: the dedupe
   (5 s per (source, panel, route, name, code)) and the 20-per-load cap
   already bound the stream, so at solo scale every event past the
   threshold is a real occurrence — a rate would just re-divide by a
   traffic number that is effectively constant. PostHog insight alert;
   the dashboard-tile spec is the Errors dashboard above.
2. **Op failure rate per op kind** — Trends with a formula,
   `op_failed / (mutation_echo + op_failed)` per `op_kind`. **Threshold:
   ≥ 25% of an op kind's echoes failing in 24 hours, or ≥ 10
   `op_failed` events for one (op_kind, error_code) in 24 hours** —
   whichever fires first; the second catches a specific catalogue code
   breaking one write kind before its share gets large. PostHog insight
   alert (SQL insight if the formula needs the per-code split).

Alert delivery (email, and any future webhook) and the live thresholds
are maintained in PostHog's project settings; this section is the spec
they are configured against. The edge function's `mcpLog` lines have no
alert — Supabase's free tier has none to configure, and `mcp_tool_call`'s
`ok` property in the Errors dashboard covers tool-failure visibility.

**Error-event budget**: errors need no sampling at current volume. The
dedupe + per-load caps bound the client stream (worst case ≈ tens of
events/day at solo scale, against the 1M/mo allowance — see rule 1),
and the server logs one JSON line per 5xx, not per request. If error
volume ever approaches the allowance, the dial is a per-(name, code)
cap like the sink's `MARK_SAMPLE_RATE`, not a blanket sample.

## The nightly perf journey (#125)

The dashboards above read real usage; the perf journey
(`e2e/j10-perf-baseline.spec.ts`) walks the same paths a person does —
dashboard → board → card → chat → back, plus a warm board reopen — once
a night against the deployed preview (`perf-nightly`, the W6 workflow in
[`ci-cd.md`](./ci-cd.md)). It is the baseline that does not depend on a
user being online:

- **What it emits**: one `perf-journey.json` artifact per run — step wall
  times, the app's own `perf.ts` marks with their warm/cold stamps
  (read through the `?perf=1` panel's hook), and every server function's
  `Server-Timing` (auth/db/total + Supabase round trips). Uploaded with
  every run (30-day retention) and echoed into the run summary.
- **Where its numbers go**: the preview column of
  [`architecture/target.md`](../architecture/target.md) — ≥ 7 days of runs
  before a phase is declared verified. The local run
  (`pnpm test:e2e:perf`, local build + stack) fills the "local stack"
  column; it is explicitly NOT a preview baseline.
- **Sign-in without an inbox**: the journey mints its magic link through
  GoTrue's admin API (`SUPABASE_SECRET_KEY` + `E2E_PERF_EMAIL`,
  preview-environment secrets — scheduled/dispatched runs only, ADR-15)
  and passes the Access gate by sending the `CF_ACCESS_*` service token
  on requests to the preview origin only — the journey fails the run if a
  request to any other origin carries it.
- The journey asserts its instrumentation (marks recorded, warm/cold
  split correct, Server-Timing present on every server-function call) —
  never a wall-clock bound; noise must not gate a deploy.

## The rt v2 proof journeys and the load script (#294)

The realtime v2 RFC's § Performance budget rows are checked two ways
(the RFC: rows 5 and 7 are proven by automated tests, the load-shaped
rows by a maintainer-run script):

- **The proof journeys** (`e2e/rt-v2-proof.spec.ts`, the `chromium` project, `pnpm test:e2e` / CI's e2e-full):
  row 5 — a settings-panel revocation delivers 0 events to the removed
  member's raw channel (a client that ignores rotate by construction)
  and the remaining member receives again ≤ 5 s; row 7 — a socket
  killed mid-burst converges ≤ 10 s through the `changes_since_board`
  catch-up; and the view-only member's forged envelope send is refused
  at the wire (the `@smoke` journey). Each prints its measured numbers
  into the run log prefixed `[rt-v2-proof]`.
- **The load script** (`scripts/rt-load.mjs`, `pnpm load:rt`) is the
  maintainer's driver for rows 1–4 and 6 against a deployed target —
  never CI, never a PR run (ADR-15). It opens N viewers (default 25) on
  one board's private topic, drives 2 changes/s plus a 10-change burst,
  and prints a JSON verdict (join p50/p95, event latency, rate,
  write-ms) labelled local or deployed by the target. Nothing secret is
  read from the repo (A10): the seat arrives as `RT_LOAD_TOKEN` (an
  access token copied from a signed-in browser) or `RT_LOAD_STORAGE`
  (a Playwright storageState), and the publishable key is read from the
  target's own HTML. Usage:
  `RT_LOAD_URL=<origin> RT_LOAD_BOARD=<board uuid> RT_LOAD_TOKEN=<token> pnpm load:rt`.

## Rules

1. **The 1M budget is a design constraint.** No high-frequency events: no
   per-row, per-keystroke, per-heartbeat telemetry. Batch, sample, or
   aggregate first; the sink emits at most one event per
   (path, minute, warm/cold side) bucket for marks — the warm/cold split
   (#125) at most doubles the worst case, and the per-load sampler
   (`MARK_SAMPLE_RATE` in `src/lib/telemetry.ts`) is the dial before the
   estimate approaches the cap, not after. Worst case at N active users:
   N × 6 open labels × 2 sides × active minutes/day; at today's solo
   scale (~10 users, ~1 active hour/day) that is ~7K events/day ≈ 216K/mo
   against the 1M allowance, plus the behavior layer's per-action events.
2. **Every allowed visit is recorded** (project config since 2026-12-28: 100% baseline,
   lower it when a month nears 5,000 recordings; also 100% on
   signup/onboarding/invite URLs, 100% of error sessions — live PostHog
   settings, not verifiable from the repo; since #122 the trigger event
   is the standard `$exception` stream — the sanitized reporter emits
   that event name without the message (`src/lib/telemetry.ts`) — so
   the project's exception-sessions trigger group reads it natively).
   Replay captures the DOM — board names, chat bodies, card text are
   content, not telemetry, and content appears on too many surfaces to
   sweep per-component. The sink's config is therefore stricter than a
   per-surface blocklist: **every** text node is masked
   (`maskTextSelector: '*'`), **every** element attribute is masked, and
   **every** input value is masked — a recording shows layout and
   interaction, never content. A surface that leaks content in a
   recording is a PII incident, not a bug.
3. **No PII ever** — emails, tokens, message bodies, board names. The
   event property allowlist is the taxonomy above; a new property needs a
   line in this table.
4. **Instrument in the same PR** as the feature (the phase walkthrough
   step 7). An unmeasured path is a bug the next phase can't see.
5. **Workers logs are the server mirror**: the logger's warn/error
   lines (`[perf]` slow reads, push failures) always emit — read them weekly (L4 rule 6); they are the
   first place a `sync_resync` spike gets explained. Realtime has no
   server producer since #296 (the v1 `live()` streams and their
   channel/system-error and fold/resync log lines are gone): the browser
   transport's own counters (`src/lib/rt/metrics.ts`) and the
   `sync_resync` event are the realtime signals. Remaining debug traces
   (card #140) are emitted in dev and test, compiled out of production by
   the `import.meta.env.DEV` gate — in production the `sync_resync` event
   is the spike signal, not the console. `console.*` itself is lint-banned outside the two loggers
   (`src/lib/logger.ts`, `src/server/logger.ts`; oxlint `no-console`
   is an error with no other exemption).
