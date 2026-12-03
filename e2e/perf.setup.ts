// The perf journey's sign-in (card #125): one storageState for the
// journey below, written the same way against every target — the local
// stack for baselines, a deployed preview for the nightly run. Unlike
// auth.setup.ts this does NOT use Mailpit (a deployed target has no
// inbox): the magic link is minted through GoTrue's admin API and
// redeemed in the browser (support/perf-auth.ts).
import { expect, test as setup } from '@playwright/test';

import { passCloudflareAccess, signInWithAdminLink } from './support/perf-auth';

setup('sign in the perf user', async ({ page }, testInfo) => {
  // The Access cookie BEFORE the first navigation: the browser must
  // already hold the origin-scoped CF_Authorization cookie (the service
  // token never rides browser requests). A no-op locally — no gate.
  // The config's baseURL, resolved the way playwright.config.ts does:
  // a project's own `use` does not carry the top-level `use`, so the
  // env override and the local default back it up.
  const baseURL = testInfo.project.use.baseURL ?? process.env.BASE_URL ?? 'http://localhost:3000';
  await passCloudflareAccess(page, baseURL);
  await page.goto('/sign-in');
  await signInWithAdminLink(page);
  await expect(page).not.toHaveURL(/\/sign-in/);
  // storageState carries the session AND the Access cookie — both are
  // origin-scoped, so the journey's context passes the gate too.
  await page.context().storageState({ path: 'e2e/.auth/perf.json' });
});
