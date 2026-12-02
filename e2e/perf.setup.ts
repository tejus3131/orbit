// The perf journey's sign-in (card #125): one storageState for the
// journey below, written the same way against every target — the local
// stack for baselines, a deployed preview for the nightly run. Unlike
// auth.setup.ts this does NOT use Mailpit (a deployed target has no
// inbox): the magic link is minted through GoTrue's admin API and
// redeemed in the browser (support/perf-auth.ts).
import { expect, test as setup } from '@playwright/test';

import { signInWithAdminLink } from './support/perf-auth';

setup('sign in the perf user', async ({ page }) => {
  await page.goto('/sign-in');
  await signInWithAdminLink(page);
  await expect(page).not.toHaveURL(/\/sign-in/);
  await page.context().storageState({ path: 'e2e/.auth/perf.json' });
});
