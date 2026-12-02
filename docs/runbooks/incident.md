# Incident response

**Type:** Runbook
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-01
**Describes:** current
**Purpose:** How to classify an incident, the first fifteen minutes, where to look, how to communicate, and when to write a postmortem.

Orbit has one maintainer, so this runbook is about not skipping steps
under stress, not about paging.

## Severity

| Sev      | Definition                                                                                       | Examples                                                                                  | Response                                  |
| -------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------- |
| **SEV1** | Data loss, data exposed across users/workspaces, a leaked credential, or prod completely down    | RLS regression lets workspace A read B; a migration destroys rows; MCP token scope bypass | Drop everything. Postmortem required      |
| **SEV2** | A core loop broken for many users (sign-in, open board, move card, MCP calls) with no workaround | Board route 500s; OAuth consent loop; deploy shipped preview config to prod               | Same day. Postmortem required             |
| **SEV3** | Degraded or partial: one feature broken, a workaround exists, or only preview is affected        | Push notifications stop; search slow; a single MCP tool errors                            | Next working session. Postmortem optional |
| **SEV4** | Cosmetic or internal                                                                             | Failed keep-alive run; a broken docs link                                                 | A card on the Orbit board                 |

When unsure, pick the higher severity and downgrade later.

## First fifteen minutes

1. **Write down the start time (UTC)** and what you saw. A card on the
   Orbit board titled `INCIDENT: <symptom>` is the log. Add each finding
   as a comment with a timestamp.
2. **Did something just ship?** Most incidents follow a deploy.
   ```bash
   gh release list --limit 5          # release-rN (prod) / preview-rN (preview)
   gh run list --workflow deploy-prod.yml --limit 5
   gh run list --workflow deploy-preview.yml --limit 5
   ```
   The release notes list the legs deployed (migrations / mcp-functions /
   worker) and the PRs included ([ci-cd.md](../ci-cd.md) → Releases). If
   a release lines up with the start time, go to
   [rollback.md](./rollback.md). Rolling back first and diagnosing after
   is usually right for SEV1–2.
3. **Contain.** Pick the smallest action that stops the harm:
   - bad Worker code → Cloudflare version rollback (rollback.md §5)
   - agent surface misbehaving → redeploy the previous MCP function, or
     have affected users revoke their connections
   - leaked credential → [rotate-secrets.md](./rotate-secrets.md)
   - data exposure → there's no maintenance mode today (audit A-46).
     Rolling the Worker back to a known-good version is the fastest
     switch.
4. **Then diagnose** with the sources below.

## Where to look

| Source           | Where                                                                                                                   | What it tells you                                                                                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy history   | GitHub Releases + Environments tab + Actions runs                                                                       | What changed and when. A failed deploy ships nothing and tags nothing (ci-cd.md W2)                                                                                                                |
| Workers Logs     | Cloudflare dashboard → Workers & Pages → `orbit` / `orbit-preview` → Logs (`observability.enabled` in `wrangler.jsonc`) | Server fn errors, `[perf]` slow reads, `[boardStream]` fold/resync lines. **3-day retention** ([observability.md](../observability.md)), so export anything you need for the postmortem right away |
| Supabase logs    | Supabase dashboard → Logs: Postgres, API (PostgREST), Auth, Realtime, Edge Functions (`mcp`)                            | RLS denials, function exceptions (`raise exception` text from `mcp_exec`), auth failures, realtime channel errors, MCP invocations                                                                 |
| PostHog          | Project shared by both envs, split by `app_environment` ([posthog.md](../posthog.md))                                   | Error and exception events, `mcp_tool_call` with `ok=false` (emitted by `supabase/functions/mcp/index.ts`), drop-offs in core events                                                               |
| The app itself   | Prod, signed in; `?perf=1` panel (`src/lib/perf.ts`)                                                                    | Reproduce. Client-side timings                                                                                                                                                                     |
| Supabase usage   | Dashboard → Usage                                                                                                       | Free-tier limits hit (DB size, egress, realtime connections, function invocations). Hitting a limit looks like an outage                                                                           |
| Cloudflare usage | Workers → Metrics                                                                                                       | Request volume and errors, CPU-limit exceptions                                                                                                                                                    |

Security-flavoured checks for a suspected SEV1 exposure:

- RLS is the only gate (AGENTS.md → Stack). Find the most recent
  migration touching the affected table's policies:
  `grep -ln "on public.<table>" supabase/migrations/*.sql | tail -3`.
- MCP scope: since `0089_mcp_fail_closed_scope.sql` the scope is
  fail-closed. NULL = unrestricted (legacy tokens only), `{}` = no
  workspace, a list = those workspaces (`mcp_scope_ok`; `mcp_exec` derives
  NULL vs `{}` from the token shape). For an "agent saw another
  workspace" report, check the token's `workspace_ops` /
  `workspace_scope` and whether 0089 is deployed on that project
  (audit A-26, Orbit card #106).

## Communication

- **Status:** Orbit has no status page. For SEV1–2 that affects real
  users, post a short note where they'll see it (today that means
  directly to affected users) and update it when resolved.
- **Data exposure or loss (SEV1):** tell the affected users what was
  exposed or lost, when, and what was done. Check
  `docs/research/legal-compliance.md` for any notification duties before
  you write.
- **Wording:** plain, specific, no blame, no speculation. Follow the
  voice rules in [brand-guidelines.md](../brand-guidelines.md).
- **Internal record:** the incident card carries the timeline, so the
  postmortem doesn't depend on memory.

## Closing

An incident is closed when:

1. the harm has stopped, and the fix or rollback is verified on the
   affected environment (rollback.md §6)
2. any emergency provider-side change (dashboard rollback, hand deploy)
   is mirrored in git, so the next deploy doesn't undo it
3. follow-ups are cards on the Orbit board

## Postmortem

**Required** for every SEV1 and SEV2. **Optional** for SEV3 when there's
something to learn, such as a near-miss on data, or the same failure
twice.

- Template: `docs/process/templates/postmortem.md` (severity, duration,
  detection, impact, UTC timeline, five whys, what went well and what
  didn't, action items as Orbit cards).
- File: `docs/postmortems/YYYY-MM-DD-<slug>.md` (the layout in
  `docs/process/README.md` §2). Blameless.
- Write it within a week while the logs still exist. Workers Logs keep
  3 days, so copy the relevant lines into the postmortem during the
  incident.
- Every action item becomes a card, and the postmortem lists the card
  numbers.

## Checklist

- [ ] Start time + symptom recorded on an `INCIDENT:` card
- [ ] Recent deploys checked; rollback considered first for SEV1–2
- [ ] Harm contained
- [ ] Logs exported before the 3-day Workers Logs window closes
- [ ] Users told (SEV1–2 with real-user impact)
- [ ] Provider-side emergency changes mirrored in git
- [ ] Postmortem written (SEV1–2) with action items as cards
