// Cancelling a queued change is the user's own choice, not a failed save:
// it takes what depends on it (a comment on a card that will now never
// exist), says so first, and raises no error.
import { expect, test, type Browser, type Page } from '@playwright/test';

import { card, column, gotoHydrated } from './support/board';
import { BOARDS, authFile } from './support/seed';

const boardUrl = `/b/${BOARDS.roadmap}`;
const panel = (page: Page) => page.getByRole('dialog', { name: 'Queued changes' });
const banner = (page: Page) =>
  page.locator('div[role="status"]').filter({ hasText: 'will sync when you reconnect' });

const queuedCount = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('orbit-outbox');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const count = open.result.transaction('ops').objectStore('ops').count();
          count.onsuccess = () => resolve(count.result);
          count.onerror = () => reject(count.error);
        };
      }),
  );

async function open(browser: Browser) {
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'allow',
  });
  const page = await context.newPage();
  await gotoHydrated(page, boardUrl);
  await expect
    .poll(
      () =>
        page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state),
      { timeout: 30_000 },
    )
    .toBe('activated');
  await expect(async () => {
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  }).toPass({ timeout: 30_000 });
  await expect(card(page, 'Seed card 1')).toBeVisible();
  return { context, page };
}

async function addCard(page: Page, title: string) {
  const todo = column(page, 'To do');
  await todo.getByRole('button', { name: '+ Add card' }).click();
  await todo.getByPlaceholder('Card title…').fill(title);
  await todo.getByRole('button', { name: 'Add', exact: true }).click();
}

async function comment(page: Page, title: string, body: string) {
  const drawer = page.getByRole('complementary');
  await card(page, title).click();
  const composer = drawer.locator('[data-placeholder^="Write a comment"]');
  await composer.click();
  await composer.fill(body);
  await drawer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(drawer.getByText(body)).toBeVisible();
  await drawer.getByRole('button', { name: '×' }).click();
}

const noFailure = async (page: Page) => {
  await expect(page.getByText(/Couldn’t|Something went wrong|was not saved/)).toHaveCount(0);
};

for (const reload of [false, true]) {
  test(`cancelling an offline card takes its comment, quietly${reload ? ' (after a reload)' : ''}`, async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    const run = `${Date.now().toString(36)}${reload ? 'r' : ''}`;
    const title = `E2E cancel card ${run}`;
    const body = `E2E cancel comment ${run}`;
    const { context, page } = await open(browser);

    await context.setOffline(true);
    await addCard(page, title);
    await comment(page, title, body);
    await expect.poll(() => queuedCount(page)).toBe(2);
    if (reload) {
      await page.reload();
      await expect(card(page, title)).toBeVisible({ timeout: 20_000 });
    }

    await banner(page).getByRole('button').click();
    const row = panel(page)
      .getByRole('listitem')
      .filter({ hasText: `Add card “${title}”` });
    await row.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(panel(page)).toContainText('This takes 1 other queued change with it');
    await panel(page).getByRole('button', { name: 'Cancel all' }).click();

    await expect.poll(() => queuedCount(page)).toBe(0);
    await expect(card(page, title)).toHaveCount(0);
    await noFailure(page);

    await context.setOffline(false);
    await page.waitForTimeout(8_000);
    await expect(card(page, title)).toHaveCount(0);
    await noFailure(page);
    await context.close();
  });
}

test('cancelling only a comment removes it and its count, quietly', async ({ browser }) => {
  test.setTimeout(150_000);
  const body = `E2E cancel only comment ${Date.now().toString(36)}`;
  const { context, page } = await open(browser);
  const before = await card(page, 'Seed card 3').innerText();

  await context.setOffline(true);
  await comment(page, 'Seed card 3', body);
  await expect.poll(() => queuedCount(page)).toBe(1);

  await banner(page).getByRole('button').click();
  await panel(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(() => queuedCount(page)).toBe(0);
  await expect.poll(() => card(page, 'Seed card 3').innerText()).toBe(before);
  await noFailure(page);

  await card(page, 'Seed card 3').click();
  await expect(page.getByRole('complementary').getByText(body)).toHaveCount(0);
  await context.setOffline(false);
  await page.waitForTimeout(8_000);
  await expect(page.getByRole('complementary').getByText(body)).toHaveCount(0);
  await noFailure(page);
  await context.close();
});
