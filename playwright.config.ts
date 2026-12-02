import { defineConfig, devices } from '@playwright/test';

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
// reused instead; CI always builds fresh.
const PORT = 3000;
const baseURL = `http://localhost:${PORT}`;
const stack = localStack();

export default defineConfig({
  testDir: './e2e',
  // Journeys share one seeded database; each one creates or restores
  // what it mutates, so files may run in parallel but tests within a
  // file run in order.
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
    },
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
  webServer: {
    command: 'pnpm build && pnpm start',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      PORT: String(PORT),
      // Client vars are baked at build time; server vars are read at boot.
      VITE_SUPABASE_URL: stack.apiUrl,
      VITE_SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
      SUPABASE_URL: stack.apiUrl,
      SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
      SUPABASE_SECRET_KEY: stack.secretKey,
    },
  },
});
