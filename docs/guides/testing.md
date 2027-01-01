# Write a database or end-to-end test

**Type:** Guide
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-02
**Last verified:** 2026-12-07
**Describes:** current
**Purpose:** Where the pgTAP and Playwright suites live, what the seed gives them, and how to add a test to each.

Both suites run against the **local Supabase stack** with the
deterministic fixtures in `supabase/seed.sql`, and neither needs a
provider credential (ADR-15). Unit and server-runtime tests (Vitest)
are covered by the commands table in
[`dev-setup.md`](../runbooks/dev-setup.md#commands).

```bash
pnpm dev:stack && pnpm dev:reset   # stack up, migrations + seed
pnpm test:db                       # pgTAP
pnpm test:e2e:browsers             # once per Playwright version
pnpm test:e2e                      # Playwright (the full suite; CI runs it sharded in e2e-full, #277)
pnpm test:e2e:smoke               # the @smoke tier — fast LOCAL subset (J0/J1/J3/J7); PRs run the full suite as e2e-full (#303)
pnpm test:e2e:network              # the network-condition matrix (#151)
```

**Before adding or changing a test, read
[`reliable-tests.md`](./reliable-tests.md).**

## The seed is the contract

`supabase/seed.sql` creates six users (`owner`, `admin`, `member`,
`viewer`, `outsider`, `beta` `@example.test`), two workspaces, five
boards with known access shapes, tags, chat, comments and three MCP
tokens; the table is in
[`dev-setup.md` → Seeded accounts](../runbooks/dev-setup.md#seeded-accounts).
Every id starts `5eed0000-` and encodes its entity type, so tests can
address rows directly. Both suites depend on its shape: change the seed
and the tests that read it in the same PR.

Tests must leave the seed as they found it. pgTAP gets this for free
(`begin … rollback`). Playwright runs against a live database, so a
journey either creates its own rows under a run-unique name
(`E2E board <run id>`) or restores what it changed (e.g. a tag
rename is renamed back in a `finally`). A failed run can still leave debris;
`pnpm dev:reset` clears it.

## pgTAP: `supabase/tests/*.test.sql`

The database is the only security gate (RLS), so its rules are tested
where they live. Files run in name order; each is one transaction:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(3);
-- act as a seeded user: claims first, then the role
select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.cards where board_id = '5eed…0003')::int, 0,
  'viewer sees no cards on Private');
-- …
select * from finish();
rollback;
```

Add a test to the file that owns its area (`02_rls` for row access,
`03_mcp_scope` for MCP token scoping, `04_invariants` for schema
rules), or a new numbered file for a new area. A known gap that is not
fixed yet is written as a `todo()` test naming its follow-up card: it
reports without failing the job, and its `todo()` line is deleted with
the fix.

## Playwright: `e2e/`

The journeys drive a **production build** served by Node on :3000
(`playwright.config.ts` builds and starts it, or reuses a server already
on :3000 locally). Port 3000 is load-bearing: the stack only sends magic
links back to the origins allowed in `supabase/config.toml`.

| File                    | Covers                                                                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.setup.ts`         | signs each role in once, saves `e2e/.auth/<role>.json`                                                                                                                     |
| `support/auth.ts`       | `signInWithMagicLink(page, email)`: the form + Mailpit                                                                                                                     |
| `support/stack.ts`      | the stack's URL and keys, from `supabase status -o env`                                                                                                                    |
| `support/seed.ts`       | the seed ids and names the journeys use                                                                                                                                    |
| `support/board.ts`      | `gotoHydrated`, `openHome`, `liveBoard`, `column`, `card` locators                                                                                                         |
| `support/network.ts`    | the matrix's condition levers: `slow3G` (CDP throttling), `flakyWrites` (route-level fault injection), `expireSession`/`expiredStorageState` (the expired-session fixture) |
| `support/perf-auth.ts`  | the perf journey's sign-in: a magic link minted via GoTrue's admin API — works against a deployed target too                                                               |
| `support/mcp-client.ts` | a fake OAuth client (PKCE) that drives the real consent page and speaks the MCP wire format                                                                                |
| `support/a11y.ts`       | `expectPageAccessible(page, key)`: the axe gate (serious/critical fail) and its shrink-only allow-list                                                                     |
| `j*.spec.ts`            | one file per journey — the full set is below                                                                                                                               |

The journeys, one file each:

| File                              | Journey                                                                                                                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `j1-sign-in.spec.ts`              | J1 — magic-link sign-in, board deep link after sign-in                                                                                                              |
| `j2-mcp-consent.spec.ts`          | J2 — MCP consent → code → PAT exchange → RPC calls → revoke                                                                                                         |
| `j3-board-crud.spec.ts`           | J3 — create board/list/card → edit → move → resolve                                                                                                                 |
| `j4-chat-comments.spec.ts`        | J4 — chat mention, comment citation, edit, delete after the question                                                                                                |
| `j5-invite-access.spec.ts`        | J5 — invite accept joins live; blocked mention → access grant                                                                                                       |
| `j6-tag-rename.spec.ts`           | J6 — one tag rename must reach the board chips and the tags hub with **zero** refetches; both journeys are known expected failures today                            |
| `canonical-card-rename.spec.ts`   | the card-level canonical (#134): one card title rename reaches the board face, the open drawer and a board-chat citation chip with **zero** observer network calls  |
| `j7-first-workspace.spec.ts`      | J7 — the first-run create: a brand-new user lands on the empty dashboard (#235); a failure keeps the form usable; no double submit                                  |
| `j8-landmarks.spec.ts`            | J8 — one `<main>` on a full load of every route (#229); the board fits the viewport at 1440x900 and 390x844, on a full load and a client navigation (#236)          |
| `j9-live-socket-lifetime.spec.ts` | J9 — only the current route's live requests stay open across dashboard and board navigation (#241)                                                                  |
| `j10-perf-baseline.spec.ts`       | J10 — the perf journey: dashboard → board → card → chat → back + a warm reopen; emits `perf-journey.json` (marks, Server-Timing, budgets)                           |
| `j11-a11y-axe.spec.ts`            | J11 — axe-core over every journey page, signed out and signed in; serious/critical violations fail unless allow-listed (#163)                                       |
| `j14-navigation.spec.ts`          | J14 — the frame: back and refresh keep the address's page and panel, old addresses forward, the palette and go keys (#166)                                          |
| `phone-app.spec.ts`               | a phone: one bar with the name in it, the left pane follows the finger, and a page in front says so                                                                 |
| `j17-welcome.spec.ts`             | J17 — a new account by email, the welcome page, an invitation after it, changed terms, and a country Orbit is not open in                                           |
| `j18-progress.spec.ts`            | J18 — Google, GitHub and email sign-in, a save and a page change that take time, and what a failure and a wrong address look like                                   |
| `net-matrix.spec.ts`              | the network-condition matrix (#151): offline, slow 3G, flaky hops, reconnect and expired sessions over the core journeys — its own project, `pnpm test:e2e:network` |

J6 is the canonical test from [`ui-data.md`](../architecture/ui-data.md):
it asserts **zero** observer refetches, not just the end state. Since
#243 both journeys pass for real: the rename reaches the board chips
through the v2 board fold's in-memory apply and every other store reader
through the workspace relay's targeted `tag-changed` op (one entity-store
write, one frame); the workspace topic folds the tag row into the detail
fork, so a rename re-runs no workspace read, and the hub's counts query
keys on the tag id set, so it does not re-fire either. The journeys'
assertions are the standing guard: any regression back to a re-read or a
re-fired query turns them red again.

Both J6 journeys measure fetches, so they run in their own Playwright
project (`chromium-canonical`) strictly after every other journey has
finished writing ([`playwright.config.ts`](../../playwright.config.ts)):
a concurrently running journey's writes legitimately resync open
observers — any `team_members` write anywhere resyncs every open
board, and J4 writes chat on the very board J6 observes — and those
fetches would read as propagation refetches that are not. The two
canonical files measure each other as noise too (r126's noise journey
writes `team_members` and board rows in J6's workspace, waking its
observers; J6's rename wakes r126's board topic through the board
stream's `tags` binding), so r126 runs in its own project
(`chromium-canonical-bindings`) strictly after J6 — the two files may
never overlap on the shared stack.

The card-level canonical (`canonical-card-rename.spec.ts`, #134) joins
the same chain: it renames a card on the very board J6 observes (the
rename wakes J6's board topic through the fold), so it runs in its own
project (`chromium-canonical-cards`) strictly after r126 — the canonical
files serialize, never overlap. Unlike J6's two journeys, its observer
asserts a fully quiet wire: the rename's POST happens on a separate
actor context, so a single observer fetch of ANY kind is a propagation
read. (Its unit counterpart,
`src/components/members/member-rename-canonical.test.tsx`, covers the
member display-name rename at the store's `writeMembers` path.)

The member-level canonical (`canonical-member-rename.spec.ts`, #134's
checklist "rename a member name: same") drives the one UI path that
renames a member — the owner's own /profile form — and holds the two
surfaces naming that member open on observing pages: the members-page
roster row and a rendered @mention chip in board chat (both resolve the
name from the entity store). It runs in its own project
(`chromium-canonical-members`) strictly after the card journey — the
four canonical files serialize, never overlap. Its zero-network
criterion is currently RED by design: a display-name rename has no
realtime propagation path to another viewer's page at all —
the workspace topic folds no display-name patch for it, the workspace relay has
no member-rename op, and the only path that eventually lands the new
name is the engines' 20-second durable-poll refetch (a full snapshot
re-read). The journey stands as the criterion's guard; the propagation
work (a relayed rename op or a accounts binding, the tag-rename
treatment) is what turns it green.

J10 measures timings, so it gets the same treatment in reverse: it runs
in its own project (`chromium-perf`, with its `perf-setup` sign-in) that
exists only under `E2E_PERF=1` or `BASE_URL` — `pnpm test:e2e:perf` —
and is never part of `pnpm test:e2e`. Its numbers land in
[`architecture/target.md`](../architecture/target.md) and the nightly
preview run ([`ci-cd.md`](../runbooks/ci-cd.md) → W6); locally it
measures the production build + local stack, which is a **local**
baseline, not a preview one.

## The network-condition matrix (#151)

`net-matrix.spec.ts` automates what was checked by hand: the core
journeys (navigate, write, chat, sign in) under five network
conditions. Each journey drives the browser's own seams — never an
application seam — so the app meets the condition exactly as a real
network presents it:

| Condition       | How it is made                                                                                                                    | The journey asserts                                                                                                                                                                                                                                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| offline         | `context.setOffline(true)` — the browser's own offline verdict (no probe needed)                                                  | edits park optimistically with their `Syncing` badges, the banner and board chip say `Offline · N pending`, nothing fails                                                                                                                                                                                                                  |
| reconnect       | `setOffline(false)` — the connectivity flip kicks the drain                                                                       | the parked queue drains, badges clear, the chip stamps `Synced`, writes are durable in a fresh context, chat lands live                                                                                                                                                                                                                    |
| slow 3G         | CDP `Network.emulateNetworkConditions` (DevTools' preset: 400 ms RTT, 400 kbps each way)                                          | dashboard → board navigation completes (by document load — Playwright's tile-click machinery stalls under this throttle while the app itself keeps working), create/rename/move all land; nothing is lost or silently failed on the slow hop; the whole journey fits its wall-clock budget (#159: 120 s against a ~25 s local measurement) |
| flaky           | `flakyWrites` route injection: the journey's own writes get a connection reset, then a 503, then pass                             | an idempotent `create-card` auto-retries and lands **exactly once** (client_op dedup); a non-idempotent `create-list` fails into the failures tray and **Retry** lands it                                                                                                                                                                  |
| session expired | `expireSession`/`expiredStorageState` — the session cookies rewritten to an access token past its `exp` with a dead refresh token | a board deep link bounces to sign-in and the magic link returns to the board; a write on a page whose session died fails honestly (badge + tray), never silently                                                                                                                                                                           |

Two rules keep the matrix trustworthy: every wait is an assertion on
an app signal (a badge clearing, the tray opening — never a sleep),
and every fault injection matches only the journey's own run id, so
the page itself keeps working the way a flaky hop really behaves.

The matrix is its own Playwright project (`chromium-network`, gated by
`E2E_NETWORK` in [`playwright.config.ts`](../../playwright.config.ts)):
`pnpm test:e2e:network` runs it (the setup project signs the roles in
first). It is deliberately **not** part of `pnpm test:e2e` — the
throttled and fault-injected journeys are slower and
condition-sensitive — so a PR only runs it when the diff touches the
paths it watches (the quality workflow's `sync` filter), and the
nightly `network-nightly` run
([`ci-cd.md`](../runbooks/ci-cd.md) → W7) runs it regardless.

### Signing in

There are no passwords. A journey that starts signed in uses a role's
saved state:

```ts
import { authFile } from './support/seed';
import { expect, test } from './support/test';
test.use({ storageState: authFile('member') });
```

A journey that tests sign-in itself starts signed out and calls
`signInWithMagicLink`: it submits the real form (whose server action
stores the PKCE verifier cookie in that browser context), reads the
newest email for that address from Mailpit's API
(`http://127.0.0.1:54324/api/v1/…`) and opens the link in the same
context. GoTrue refuses a second link for one address within a second,
so concurrent sign-ins use different seeded addresses.

For two people at once, open one context per role with
`browser.newContext({ storageState: authFile(role), serviceWorkers: 'block' })`.

### Writing a journey

- Select by role and visible text (`getByRole('button', { name: … })`).
  The board's own `data-column` / `data-card` attributes back the
  `column()` / `card()` helpers. Add a `data-testid` only when nothing
  user-visible identifies an element.
- After a full page load, wait for hydration (`gotoHydrated`) before
  clicking: SSR renders real buttons before their handlers attach, and a
  click in that window is lost.
- Wait for the app's own signals, never a fixed sleep: a pending badge
  clearing, an optimistic row's id swapping to the database id, a
  server-function response.
- Prove durability where it matters by reading from a fresh context
  (no device cache, no optimistic state).
- Tag the journeys that must stay fast for LOCAL iteration with
  `{ tag: '@smoke' }` (`pnpm test:e2e:smoke`) — in CI every journey
  runs on every PR: the full suite gates PRs as the `e2e-full`
  check (#303), so the tag no longer selects a smaller PR tier
  (#277's two-tier split closed the gap that let non-smoke
  regressions reach preview red).
- A known product bug gets a `test.fail()` repro naming it: the suite
  stays green, and the repro turns red the day the bug is fixed so the
  workaround can be deleted.

Journeys import `test` and `expect` from `./support/test`, run one at a
time, and fail if they leave the shared seed changed
([`reliable-tests.md`](./reliable-tests.md)).

On failure, `test-results/` holds the trace, video and screenshot
(`pnpm exec playwright show-trace <trace.zip>`); CI uploads the same as
the `playwright-report` artifact.
