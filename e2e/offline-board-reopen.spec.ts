// #262: a card and a comment on it made offline, with the app closed and
// the BOARD reopened before the connection returns (offline-queue drains
// from the dashboard instead). Two things went wrong on this path: the
// comment showed under every other card's drawer, and the board's own
// queue added it and tried to send it in the same instant, so it never
// left until a reload.
import { expect, test, type Page } from '@playwright/test';

import { card, column, gotoHydrated } from './support/board';
import { authFile, BOARDS } from './support/seed';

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

test('a card and comment made offline stay on their card and send from the reopened board', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const run = Date.now().toString(36);
  const title = `E2E reopen card ${run}`;
  const body = `E2E reopen comment ${run}`;
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'allow',
  });

  let page = await context.newPage();
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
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

  await context.setOffline(true);
  const todo = column(page, 'To do');
  await todo.getByRole('button', { name: '+ Add card' }).click();
  await todo.getByPlaceholder('Card title…').fill(title);
  await todo.getByRole('button', { name: 'Add', exact: true }).click();

  const drawer = page.getByRole('complementary');
  await card(page, title).click();
  const composer = drawer.locator('[data-placeholder^="Write a comment"]');
  await composer.click();
  await composer.fill(body);
  await drawer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(drawer.getByText(body)).toBeVisible();
  await drawer.getByRole('button', { name: '×' }).click();

  // Another card's drawer holds its own comments only.
  await card(page, 'Seed card 2').click();
  await expect(drawer.getByText('Seed card 2').first()).toBeVisible();
  await expect.poll(() => queuedCount(page)).toBe(2);
  await expect(drawer.getByText(body)).toHaveCount(0);
  await drawer.getByRole('button', { name: '×' }).click();

  await page.close();
  page = await context.newPage();
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(card(page, title)).toBeVisible({ timeout: 15_000 });
  await card(page, 'Seed card 2').click();
  await expect(page.getByRole('complementary').getByText(body)).toHaveCount(0);
  await page.getByRole('complementary').getByRole('button', { name: '×' }).click();

  // Back online with the board open: both leave without a reload. A
  // record written moments before the page closed is protected from a
  // second sender for 15 s, so give the queue longer than that.
  await context.setOffline(false);
  await expect.poll(() => queuedCount(page), { timeout: 60_000 }).toBe(0);
  // Soon after, not only once the engine's 60 s sweep gives up: one card
  // (not the temp row beside the server's) and nothing left "Syncing".
  await expect(card(page, title)).toHaveCount(1, { timeout: 25_000 });
  await expect(page.getByText(/Syncing/)).toHaveCount(0, { timeout: 25_000 });
  await card(page, title).click();
  await expect(
    page.getByRole('complementary').locator('[data-comment-id]').filter({ hasText: body }),
  ).toHaveCount(1, { timeout: 25_000 });

  await context.close();
});
