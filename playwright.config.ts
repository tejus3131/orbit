import { defineConfig, devices, type Project } from '@playwright/test';

import { startMockPosthog } from './e2e/support/mock-posthog';
import { localStack } from './e2e/support/stack';

// The journeys run against a PRODUCTION build served by Node
// (`pnpm build && pnpm start`), not the Vite dev server: dev compiles
// modules on first request, so the first visit to each route takes
// seconds and timing-sensitive steps flake; the build is also what
// ships (the same bundle, minus workerd). Port 3000 is load-bearing:
// GoTrue only redirects magic links to the origins allow-listed in
// supabase/config.toml (`http://localhost:3000/auth/confirm`).
//
// Locally an already-running server on :3000 (e.g. `pnpm dev:node`) is
// reused instead; CI always builds fresh. BASE_URL overrides the target
// (and skips the local server + stack entirely): the nightly perf run
// (docs/runbooks/ci-cd.md) points it at preview.
const PORT = 3000;
const REMOTE = process.env.BASE_URL ?? null;
const baseURL = REMOTE ?? `http://localhost:${PORT}`;
const stack = REMOTE ? null : localStack();
// The flags stand-in (card #289): the webServer's POSTHOG_* env points at
// it, so the flags runtime evaluates through the real provider path, and
// the mock scopes rt_v2_board to the board-surface journey's signed-in
// viewer (by distinct_id — see mock-posthog.ts). The suite's other
// journeys evaluate the registry fallbacks — the flag-off surface,
// byte-identical to preview — so the latency/refetch journeys (r126,
// access-grant-live, j3, the canonicals) verify A7 in CI. A deployed
// target (REMOTE) keeps its own PostHog.
const mockPosthog = REMOTE ? null : await startMockPosthog();

// The canonical journeys (J6, r126, the card-rename canonical, the
// member-rename canonical) measure observer fetches, and the perf journey
// (J10) measures timings — both need a quiet fabric, so each runs in its
// own project, strictly after every other journey — see the project
// definitions below. The four canonical files also measure EACH OTHER as
// noise (J6's rename wakes the board topic through its `tags` binding;
// r126's noise writes wake any open workspace-A page; the card-rename and
// member-rename journeys write on the same board/workspace J6 observes),
// so they serialize as a four-project chain, never as parallel files.
const J6_CANONICAL = /j6-tag-rename\.spec\.ts/;
const R126_CANONICAL = /r126-scoped-bindings\.spec\.ts/;
const CARDS_CANONICAL = /canonical-card-rename\.spec\.ts/;
const MEMBERS_CANONICAL = /canonical-member-rename\.spec\.ts/;
const CANONICAL =
  /(j6-tag-rename|r126-scoped-bindings|canonical-card-rename|canonical-member-rename)\.spec\.ts/;
const PERF_JOURNEY = /j10-perf-baseline\.spec\.ts/;
// The network-condition matrix (#151): offline, slow 3G, flaky hops,
// reconnect and expired sessions over the core journeys. Its own
// project (E2E_NETWORK, `pnpm test:e2e:network`) — the conditions are
// slower and condition-sensitive, so it gates sync/SW/cache PRs and
// the nightly run instead of quality's network-matrix job.
const NETWORK_JOURNEY = /net-matrix\.spec\.ts/;

// The perf projects (J10) exist only under E2E_PERF/BASE_URL — and they
// record nothing but their numbers: a trace, video or failure
// screenshot from these runs would carry the Access session cookie and
// the sign-in token's URL, and a red nightly's artifacts upload to a
// public repo. The functional projects keep their retain-on-failure
// behavior.
const PERF_PROJECTS: Project[] = [
  {
    name: 'perf-setup',
    testMatch: /perf\.setup\.ts/,
    use: { trace: 'off', video: 'off', screenshot: 'off' },
  },
  {
    name: 'chromium-perf',
    use: { ...devices['Desktop Chrome'], trace: 'off', video: 'off', screenshot: 'off' },
    dependencies: ['perf-setup'],
    testMatch: PERF_JOURNEY,
  },
];

export default defineConfig({
  testDir: './e2e',
  // Journeys share one seeded database; each one creates or restores
  // what it mutates, so files may run in parallel but tests within a
  // file run in order. The one exception is the canonical journeys
  // (J6), which measure fetches and need a quiet fabric — see the
  // `chromium-canonical` project.
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Two workers: the journeys share one local stack, and its Realtime
  // delays live propagation under heavier parallel load.
  workers: 2,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    // Preview is Cloudflare-Access-gated, but the service-token pair is
    // NOT attached here: context-wide extraHTTPHeaders would ride every
    // request — including cross-origin ones to Supabase and any third
    // party (a credential leak into a public repo's artifacts, and a
    // CORS preflight breaker). The perf projects add the headers to
    // requests for the target origin only (e2e/support/perf-auth.ts);
    // locally the env is empty and that is a no-op.
    // The service worker caches the shell across tests and would make
    // a signed-out navigation depend on what a previous test cached.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup'],
      // J6 and J10 run in their own projects below; so does the
      // network matrix.
      testIgnore: [CANONICAL, PERF_JOURNEY, NETWORK_JOURNEY],
    },
    // The measurement journeys (J6's fetch counts, r126's push counts)
    // assert ZERO — or exactly-one — observer activity during a write's
    // propagation, and are only valid on a quiet fabric: a concurrently
    // running journey's writes legitimately resync open observers (J4
    // writes chat on the very board J6 observes), and those fetches
    // would read as propagation refetches that are not. Hence this
    // project runs strictly after every other journey has finished
    // writing. (#126 scoped the bindings, so cross-workspace writes no
    // longer resync strangers — but a same-workspace write still
    // legitimately wakes a same-workspace observer.)
    {
      name: 'chromium-canonical',
      use: { ...devices['Desktop Chrome'] },
      dependencies: [
        ...(process.env.E2E_WEBKIT ? ['webkit'] : []),
        // E2E_CANONICAL_ONLY (pnpm test:e2e:canonical) runs the chain on
        // its OWN stack (the e2e-full workflow's canonical job, #277):
        // physical isolation replaces the wait-for-quiet ordering, so the
        // `chromium` dependency drops there — and `setup` takes its
        // place: the chain reaches the sign-in states only THROUGH
        // `chromium` normally, so dropping it alone left the canonical
        // job without e2e/.auth/*.json (the first e2e-full run caught
        // exactly that: every canonical journey died on a missing
        // storage state).
        ...(process.env.E2E_CANONICAL_ONLY ? ['setup'] : ['chromium']),
        // The matrix writes to the shared boards too — it must be quiet
        // before the canonical journeys measure.
        ...(process.env.E2E_NETWORK ? ['chromium-network'] : []),
      ],
      testMatch: J6_CANONICAL,
    },
    // r126 measures EXACT push counts while deliberately writing
    // team_members and board rows in workspace A — writes that
    // legitimately wake any same-workspace observer, including J6's.
    // Playwright has no per-project `workers`, so the two files
    // serialize as two projects in a dependency chain (#243: with the
    // J6 journeys unmasked, the overlap went CI-red — a rename woke
    // r126's board topic mid-measure, and r126's noise woke J6's
    // workspaceStream).
    {
      name: 'chromium-canonical-bindings',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['chromium-canonical'],
      testMatch: R126_CANONICAL,
    },
    // The card-level canonical test (#134 closeout): a card title rename
    // must reach the face, the open drawer and a board-chat citation chip
    // with zero network calls beyond the rename's own POST. It writes on
    // the same board J6 observes (a rename wakes J6's board topic through
    // the fold), so it runs strictly after r126 in the same chain — the
    // three canonical files may never overlap on the shared stack.
    {
      name: 'chromium-canonical-cards',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['chromium-canonical-bindings'],
      testMatch: CARDS_CANONICAL,
    },
    // The member-level canonical test (#134's checklist: "rename a member
    // name: same"): a member's display-name rename must reach the roster
    // row and a rendered @mention chip with zero network calls beyond the
    // rename's own POST. It writes on the same workspace the other
    // canonical files' observers hold (the roster, the chat), so it runs
    // strictly after the card journey in the same chain — the four
    // canonical files may never overlap on the shared stack.
    {
      name: 'chromium-canonical-members',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['chromium-canonical-cards'],
      testMatch: MEMBERS_CANONICAL,
    },
    // The network matrix's own project (#151): exists only under
    // E2E_NETWORK (`pnpm test:e2e:network`), so `pnpm test:e2e` — the
    // PR job — never grows by the throttled and fault-injected
    // journeys; sync/service-worker/cache PRs and the nightly run
    // (docs/runbooks/ci-cd.md) are what run it.
    ...(process.env.E2E_NETWORK
      ? [
          {
            name: 'chromium-network',
            use: { ...devices['Desktop Chrome'] },
            dependencies: ['setup'],
            testMatch: NETWORK_JOURNEY,
          },
        ]
      : []),
    // The perf journey (J10, card #125) and its own sign-in: the journey
    // measures open timings and harvests Server-Timing, so it never
    // runs inside the functional gate (`pnpm test:e2e` — the projects
    // exist only under E2E_PERF/REMOTE, the E2E_WEBKIT pattern). Its
    // sign-in does not use Mailpit: the perf target may be a deployed
    // environment (BASE_URL — the nightly preview run,
    // docs/runbooks/ci-cd.md W6), so the magic link is minted through
    // GoTrue's admin API (e2e/support/perf-auth.ts).
    ...(process.env.E2E_PERF || REMOTE ? PERF_PROJECTS : []),
    // Opt-in: `E2E_WEBKIT=1 pnpm test:e2e:smoke` also runs the smoke
    // journeys in WebKit (needs `pnpm exec playwright install webkit`).
    ...(process.env.E2E_WEBKIT
      ? [
          {
            name: 'webkit',
            use: { ...devices['Desktop Safari'] },
            dependencies: ['setup'],
            grep: /@smoke/,
          },
        ]
      : []),
  ],
  // BASE_URL runs against a deployed target: no local server to start
  // (and, without one, no stack to read).
  ...(REMOTE
    ? {}
    : {
        webServer: {
          command: 'pnpm build && pnpm start',
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 180_000,
          stdout: 'ignore',
          stderr: 'pipe',
          env: {
            PORT: String(PORT),
            // Compiles in the panel fault seam (card #118), off in deploys.
            E2E_FAULTS: '1',
            // Client vars are baked at build time; server vars are read at boot.
            VITE_SUPABASE_URL: stack!.apiUrl,
            VITE_SUPABASE_PUBLISHABLE_KEY: stack!.publishableKey,
            SUPABASE_URL: stack!.apiUrl,
            SUPABASE_PUBLISHABLE_KEY: stack!.publishableKey,
            SUPABASE_SECRET_KEY: stack!.secretKey,
            // The flags stand-in (e2e/support/mock-posthog.ts): the key is
            // a placeholder that satisfies the registry's length check —
            // the mock answers every /flags POST with the same values.
            POSTHOG_HOST: mockPosthog!.host,
            POSTHOG_KEY: 'e2e-mock-flags-key-000000000000',
          },
        },
      }),
});
