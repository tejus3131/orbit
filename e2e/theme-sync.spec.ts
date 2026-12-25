// A theme is one choice for one person: every open page follows it, and a
// quick second click is never lost.
import { expect, test, type Page } from './support/test';

import { gotoHydrated } from './support/board';
import { authFile } from './support/seed';

test('a theme change reaches every open page of the account at once', async ({ browser }) => {
  const laptop = await browser.newContext({ storageState: authFile('viewer') });
  const phone = await browser.newContext({ storageState: authFile('viewer') });
  const [tab, otherTab, device] = [
    await laptop.newPage(),
    await laptop.newPage(),
    await phone.newPage(),
  ];
  const isDark = (page: Page, dark: boolean) =>
    dark
      ? expect(page.locator('html')).toHaveClass(/\bdark\b/)
      : expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  const option = (page: Page, name: string) => page.getByRole('radio', { name });
  try {
    // The second device holds its personal topic before anything changes.
    const joined = device.waitForEvent('websocket').then((socket) =>
      socket.waitForEvent('framereceived', {
        predicate: ({ payload }) => /user:.*phx_reply.*"ok"/.test(String(payload)),
      }),
    );
    for (const page of [tab, otherTab, device]) await gotoHydrated(page, '/home/appearance');
    await joined;

    // Saves land at once but answer late, so pages hear of each other's
    // changes while their own is still on its way.
    await laptop.route(
      (url) => url.pathname.startsWith('/_server'),
      async (route) => {
        const response = await route.fetch();
        if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 800));
        await route.fulfill({ response });
      },
    );
    await option(tab, 'Light').click();
    await option(tab, 'Dark').click();
    for (const page of [tab, otherTab, device]) {
      await isDark(page, true);
      await expect(option(page, 'Dark')).toBeChecked();
    }

    // Three clicks while the first is still being saved: the last one stays,
    // also in the tab whose own choice has not come back yet.
    for (const name of ['Light', 'Dark', 'Light']) await option(otherTab, name).click();
    for (const page of [tab, otherTab, device]) {
      await isDark(page, false);
      await expect(option(page, 'Light')).toBeChecked();
    }
    await expect
      .poll(async () => {
        await device.reload();
        return option(device, 'Light').isChecked();
      })
      .toBe(true);
  } finally {
    await laptop.unrouteAll({ behavior: 'wait' });
    await option(tab, 'System').click();
    await expect(option(tab, 'System')).toBeChecked();
    await laptop.close();
    await phone.close();
  }
});
