// Offline is read-only (ADR-0026): everything saved can be read, nothing
// can be started, each place says why, and it all comes back on
// reconnect without a reload.
import { expect, test, type Page } from './support/test';

import {
  card,
  column,
  gotoHydrated,
  liveBoard,
  openWorkspace,
  boardPanelsLoaded,
} from './support/board';
import { dropMidSend } from './support/network';
import { BOARDS, authFile } from './support/seed';

const queuedCount = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('orbit-outbox');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          if (!open.result.objectStoreNames.contains('ops')) return resolve(0);
          const count = open.result.transaction('ops').objectStore('ops').count();
          count.onsuccess = () => resolve(count.result);
          count.onerror = () => reject(count.error);
        };
      }),
  );

test('offline: the board, its cards and chat read, and nothing can be changed', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(card(page, 'Seed card 1')).toBeVisible();
  const drawer = page.getByRole('complementary');
  const composer = drawer.locator('[data-placeholder^="Write a comment"]');

  // Open the card once so its comments are saved, with a draft typed.
  await card(page, 'Seed card 1').click();
  await drawer.getByRole('tab', { name: /Comments/ }).click();
  await composer.click();
  await composer.fill('half-typed before the drop');

  // The chat panel is opened offline below.
  await boardPanelsLoaded(page);
  await context.setOffline(true);

  await test.step('the drawer: no composer, no resolve, and it says why', async () => {
    await expect(drawer.getByText(/You’re offline\. You can read/)).toBeVisible();
    await expect(composer).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Finish', exact: true })).toHaveCount(0);
  });

  await test.step('the connection returns with the drawer open: the draft is there', async () => {
    await context.setOffline(false);
    await expect(composer).toContainText('half-typed before the drop', { timeout: 20_000 });
    await context.setOffline(true);
    await expect(composer).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
  });

  await test.step('the board: no add, rename, resolve or drag', async () => {
    await expect(page.getByText('Offline · read only')).toBeVisible();
    await expect(page.getByRole('button', { name: '+ Add card' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '+ Add list' })).toHaveCount(0);
    await expect(page.getByTitle(/Resolve card/)).toHaveCount(0);
    await expect(card(page, 'Seed card 1')).not.toHaveAttribute('draggable', 'true');
    await expect(page.getByText('Offline — read only until you reconnect')).toBeVisible();
  });

  await test.step('board chat: reading only', async () => {
    await liveBoard(page).getByTitle('Board chat').click();
    await expect(page.getByText(/chatting is back when you reconnect/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await page.getByRole('complementary').getByTitle('Close').click();
    await expect(page.getByText(/chatting is back when you reconnect/)).toHaveCount(0);
  });

  expect(await queuedCount(page)).toBe(0);

  await test.step('reconnect: editing returns without a reload', async () => {
    await context.setOffline(false);
    await expect(column(page, 'To do').getByRole('button', { name: '+ Add card' })).toBeVisible({
      timeout: 20_000,
    });
  });

  await context.close();
});

test('offline dashboard: boards read, none can be created or deleted', async ({ browser }) => {
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await openWorkspace(page);
  const create = page.getByRole('button', { name: '+ New board' });
  await expect(create).toBeEnabled();

  await context.setOffline(true);
  await expect(create).toBeDisabled();
  await expect(page.getByTitle('Delete board')).toHaveCount(0);
  await expect(page.getByText('You’re offline: your boards are here to read')).toBeVisible();

  await context.setOffline(false);
  await expect(create).toBeEnabled({ timeout: 20_000 });
  await context.close();
});

test('a change being sent when the connection drops is kept, and can be cancelled', async ({
  browser,
}) => {
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  const title = `E2E mid-send ${Date.now().toString(36)}`;
  await dropMidSend(context, title);

  const wip = column(page, 'In progress');
  await wip.getByRole('button', { name: '+ Add card' }).click();
  await wip.getByPlaceholder('Card title…').fill(title);
  await wip.getByRole('button', { name: 'Add', exact: true }).click();

  const banner = page.getByRole('button', {
    name: 'Offline — read only · 1 change will send when you reconnect',
  });
  await banner.click();
  await expect(page.getByText(`Add card “${title}” to “In progress”`)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await expect.poll(() => queuedCount(page)).toBe(0);
  await expect(card(page, title)).toHaveCount(0);
  await context.setOffline(false);
  // Editing returns (this column's composer was left open, so ask another).
  await expect(column(page, 'To do').getByRole('button', { name: '+ Add card' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(card(page, title)).toHaveCount(0);
  await context.close();
});
