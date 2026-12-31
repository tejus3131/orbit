// J18: whatever takes time says so, and so does how it ended (ADR-0045).
// Requests are held on the wire, so nothing here changes the seed.
import { existsSync } from 'node:fs';

import { expect, test, type Page, type Route } from './support/test';
import { gotoHydrated } from './support/board';
import { WORKSPACE_ALPHA, authFile } from './support/seed';

const shot = async (page: Page, name: string) => {
  const folder = process.env.SHOTS;
  if (folder && existsSync(folder)) await page.screenshot({ path: `${folder}/${name}.png` });
};
const activity = (page: Page) => page.locator('[data-activity] .orb-mark');
/** Keep every matching call waiting. */
async function hold(page: Page, name: string): Promise<Route[]> {
  const held: Route[] = [];
  await page.route(`**/_server/**${name}*`, (route) => {
    held.push(route);
  });
  return held;
}

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const provider of ['Google', 'GitHub']) {
    test(`${provider}: the pressed button waits, a refusal gives it back`, async ({ page }) => {
      const held = await hold(page, 'signInWithProvider');
      await gotoHydrated(page, '/auth');
      await page.getByRole('button', { name: `Continue with ${provider}` }).click();

      const pressed = page.getByRole('button', { name: `Opening ${provider}…` });
      await expect(pressed).toBeVisible();
      await expect(pressed).toHaveAttribute('aria-busy', 'true');
      await expect(page.locator('main button[aria-busy="true"]')).toHaveCount(1);
      await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeDisabled();
      await shot(page, `auth-${provider}`);

      await expect.poll(() => held.length).toBe(1);
      await held[0]!.fulfill({ status: 500, body: 'simulated refusal' });
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(page.getByRole('button', { name: `Continue with ${provider}` })).toBeEnabled();
      await shot(page, `auth-${provider}-refused`);
    });
  }

  test('email: the form waits, and ends on a tick', async ({ page }) => {
    const held = await hold(page, 'signIn-');
    await gotoHydrated(page, '/auth');
    await page.getByLabel('Email').fill('nobody@example.test');
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(
      page.locator('form[aria-busy="true"] button[type="submit"]').first(),
    ).toBeVisible();
    await expect.poll(() => held.length).toBe(1);
    await shot(page, 'auth-email');
    await held[0]!.abort();
    await gotoHydrated(page, '/auth?sent=1');
    await expect(page.locator('.orb-mark[data-state="success"]')).toBeVisible();
    await shot(page, 'auth-sent');
  });

  test('an address that does not exist has its own picture', async ({ page }) => {
    await page.goto('/no-such-page');
    await expect(page.locator('.orb-mark[data-state="missing"]')).toBeVisible();
    await shot(page, '404');
  });
});

test.describe('signed in', () => {
  test.use({ storageState: authFile('owner') });

  test('a slow save turns in the button and the top bar, and a failure breaks both', async ({
    page,
  }) => {
    const held = await hold(page, 'renameWorkspace');
    await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/settings`);
    await expect(activity(page)).toHaveCount(0);
    await page.getByRole('textbox', { name: 'Workspace name' }).fill('Never saved');
    await page
      .locator('form', { has: page.getByLabel('Workspace name') })
      .getByRole('button')
      .click();
    await expect(page.locator('main button[aria-busy="true"]')).toBeVisible();
    await expect(activity(page)).toHaveAttribute('data-state', 'loading');
    await shot(page, 'save-waiting');
    await expect.poll(() => held.length).toBe(1);
    await held[0]!.fulfill({ status: 500, body: 'simulated failure' });
    await expect(activity(page)).toHaveAttribute('data-state', 'issue');
    await expect(page.locator('.orb-toast .orb-mark[data-state="issue"]')).toBeVisible();
    await shot(page, 'save-failed');
    // It has said it; the toast stays.
    await expect(activity(page)).toHaveCount(0);
  });

  test('a page that takes time turns the top bar until it is there', async ({ page }) => {
    await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}`);
    // The next page's own file is held: a new visit has none of them yet.
    const held: Route[] = [];
    await page.route('**/_server/**', (route) => {
      if (/getWorkspaceSnapshot|readWorkspaceDetail/.test(route.request().url())) held.push(route);
      else void route.continue();
    });
    await page.route('**/assets/*.js', (route) => void held.push(route));
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Tags' })
      .click();
    await expect(activity(page)).toHaveAttribute('data-state', 'loading');
    await shot(page, 'page-waiting');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await Promise.all(held.map((route) => route.continue().catch(() => undefined)));
    await expect(page).toHaveURL(/\/tags$/);
    await expect(activity(page)).toHaveCount(0);
  });
});
