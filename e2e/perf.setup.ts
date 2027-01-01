// The perf journey's sign-in (card #125): one storageState for the
// journey below, written the same way against every target — the local
// stack for baselines, a deployed preview for the nightly run. Unlike
// auth.setup.ts this does NOT use Mailpit (a deployed target has no
// inbox): the magic link is minted through GoTrue's admin API and
// redeemed in the browser (support/perf-auth.ts).
import { expect, test as setup } from '@playwright/test';

import { passWelcome } from './support/auth';
import { passCloudflareAccess, signInWithAdminLink } from './support/perf-auth';

setup('sign in the perf user', async ({ page }, testInfo) => {
  // The Access headers before the first navigation (a no-op locally —
  // no gate).
  // The config's baseURL, resolved the way playwright.config.ts does:
  // a project's own `use` does not carry the top-level `use`, so the
  // env override and the local default back it up.
  const baseURL = testInfo.project.use.baseURL ?? process.env.BASE_URL ?? 'http://localhost:3000';
  await passCloudflareAccess(page.context(), baseURL);
  await page.goto('/auth');
  await signInWithAdminLink(page);
  await expect(page).not.toHaveURL(/\/auth/);
  await passWelcome(page);
  // storageState carries the app session; the Access headers are added
  // per request, so the journey installs them again for its own context.
  await page.context().storageState({ path: 'e2e/.auth/perf.json' });
});
