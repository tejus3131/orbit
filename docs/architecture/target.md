# Performance baseline

**Type:** Reference  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-02  
**Last verified:** unverified  
**Describes:** evidence  
**Review trigger:** a perf-journey run materially changes the numbers, or a budget changes  
**Purpose:** Where the performance baseline's numbers live, and which environment each column was measured in.

The budgets (what "fast" means) are locked in
[`performance.md`](./performance.md); the phase status lives in
[`overview.md` → Part 3](./overview.md#part-3--phase-status). This doc
holds the measured numbers (card #125): what was recorded, on which
environment, and how to re-measure. The free-tier ceilings those
measurements must keep working within — per vendor, with the escape
hatches — are [`../runbooks/capacity.md`](../runbooks/capacity.md).

**Read the column headers literally.** The "local stack" numbers below
were measured on one laptop against the local Supabase stack — they are
a smoke test of the instrumentation and an order-of-magnitude anchor,
NOT a preview baseline and never a prod one. Only the preview column —
filled from ≥ 7 days of the nightly perf journey
([`ci-cd.md`](../runbooks/ci-cd.md) → W6) — can back a "phase verified"
claim, and the maintainer fills it.

## How the numbers are taken

| Surface                                 | What it measures                                                         | How it is taken                                                                                                                                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Perf marks (`page_open` / `panel_open`) | open → first paint, warm (cache) vs cold (wire)                          | the app's own marks (`src/lib/perf.ts`), read by the perf journey (`e2e/j10-perf-baseline.spec.ts`) and by real traffic through the telemetry sink (`src/lib/telemetry.ts`, one event per label·minute·warm side) |
| `Server-Timing`                         | per server-function call: auth ms, db ms, total ms, Supabase round trips | the `Server-Timing` response header (`src/server/server-timing.ts`), harvested by the journey and readable in browser devtools                                                                                    |

Local re-measure: a clean seeded stack (`supabase db reset`) with the
stack mutex held (no concurrent runs — measurements on a shared stack
are noise), then `pnpm test:e2e:perf` — the artifact is
`test-results/**/perf-journey.json`. Preview numbers come from the W6
workflow's artifacts, never from a local run.

## Baseline (measured 2026-12-03)

Conditions for the local-stack column: the journey (`pnpm test:e2e:perf`,
one run) against the local Supabase CLI stack freshly reset to the seed,
the production build served on :3000, headless Chromium, measured under
the stack mutex. One journey = one sample per label, not a percentile —
the p50/p95 columns come from PostHog (real traffic) and from ≥ 7
preview nights.

### Perf marks — open paths (the budgets of `performance.md`)

| Path                                              | Budget                           | Local stack (cold)                                            | Local stack (warm)              | Preview (≥ 7 nights) |
| ------------------------------------------------- | -------------------------------- | ------------------------------------------------------------- | ------------------------------- | -------------------- |
| `dashboard-open` (`page_open:dashboard`)          | ≤ 100 ms warm / ≤ 1.5 s p95 cold | 18 ms                                                         | 8 ms                            | — maintainer —       |
| `board-open` (`page_open:board`)                  | same                             | 66 ms                                                         | 10 ms                           | — maintainer —       |
| `ws-detail-open` (`page_open:ws-detail`)          | same                             | 10 ms                                                         | 1 ms                            | — maintainer —       |
| `board-chat-open` (`panel_open:board-chat`)       | same                             | — (opened warm: the board page seeds the chat cache)          | 14 ms                           | — maintainer —       |
| `card-comments-open` (`panel_open:card-comments`) | same                             | 19 ms                                                         | — (not reopened by the journey) | — maintainer —       |
| `card-timeline-open` (`panel_open:card-timeline`) | same                             | — (the drawer's settings tab; the journey keeps the chat tab) | —                               | — maintainer —       |

All measured opens sit inside their budgets; the revalidate marks
(`board-revalidate` 66 ms, `ws-detail-revalidate` 31–35 ms,
`card-comments-revalidate` 19 ms, `board-chat-revalidate` 24 ms,
`boards-revalidate` 18 ms) are inside the ≤ 300 ms
revalidate budget. The warm/cold contract is visible in both pairs the
journey walks cold-then-warm: `dashboard-open` 18 → 8 ms and
`board-open` 66 → 10 ms — the cache, not the wire. (The artifact also
carries a probe board's marks — 21 ms cold open — from the
card-less-board probe below; honest data, not a second sample of the
journey board.)

### Server-Timing — per server function (local stack, one journey)

45 calls across 16 functions. The shape, grouped by role (the artifact
carries every call):

| Function (grouped)                                                                     | Calls | total ms | Supabase round trips |
| -------------------------------------------------------------------------------------- | ----- | -------- | -------------------- |
| `getWorkspaceSnapshot`                                                                 | 2     | 22–55    | 12                   |
| `getMyWorkspaces`                                                                      | 4     | 9–19     | 3                    |
| `getCrossBoardCards`                                                                   | 3     | 12–23    | 1                    |
| `getMyStatus`                                                                          | 4     | 10–13    | 2                    |
| `markBoardNotificationsSeen`                                                           | 3     | 9        | 2                    |
| `markCardNotificationsSeen`                                                            | 1     | 11       | 2                    |
| `fetchBoardChatSeen`                                                                   | 3     | 8–18     | 2                    |
| `getChatPref`                                                                          | 2     | 8–9      | 2                    |
| `getCardComments`                                                                      | 1     | 8        | 2                    |
| `switchWorkspace`                                                                      | 1     | 9        | 2                    |
| `getWorkspaceBoardList`                                                                | 3     | 3–6      | 1                    |
| `myMembershipWatch`                                                                    | 3     | 0        | 0                    |
| live streams (`boardsStream`, `boardStream`, `workspaceStream`, `notificationsStream`) | 15    | 0–1      | 0                    |

The snapshot-reads carry the db time; the stream subscriptions are
subscribe-only (0 round trips). The single heaviest call —
`getWorkspaceSnapshot`, 22–55 ms over 12 round trips (two board visits,
hence two snapshots) — is the consolidation phase's known target.

This table is a snapshot of one journey's calls — it shows the shape
(which functions cost what, and how many round trips each makes), not a
stable percentile; a p50/p95 per function needs more runs than one
nightly journey produces.

### Journey step wall times (orientation only — not budgeted)

| Step              | Local stack | Preview |
| ----------------- | ----------- | ------- |
| boot-and-flag     | 89 ms       | —       |
| dashboard         | 173 ms      | —       |
| board-cold        | 5201 ms *   | —       |
| card-drawer       | 42 ms       | —       |
| board-chat        | 72 ms       | —       |
| back-to-dashboard | 52 ms       | —       |
| board-warm        | 134 ms      | —       |

\* this run's board-cold step probed one card-less board first (the
journey clicks dashboard links until one paints a card — leftover empty
boards exist on a shared stack); the 5 s is that probe's timeout, not
an open time. The marks above are the honest per-path numbers.

Wall times include Playwright's own polling overhead; the marks (above)
are the honest per-path numbers.
