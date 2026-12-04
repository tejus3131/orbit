// O2: the offline queue panel (card #258). Offline, the banner is the
// queue's ENTRY: a parked change turns the chip into the button that
// opens the panel, where the change sits with its plain sentence and
// its state, and can be cancelled. A cancelled change is removed from
// the durable queue AND reverted on the live board, so it never
// arrives — reconnecting with an empty queue sends nothing.
//
// The journey owns its context with the service worker blocked (the
// net-matrix pattern, e2e/offline-queue.spec.ts): the queue's
// durability needs no worker (IndexedDB is the store), and the panel
// is pure app UI — no synthetic responses in the way.
import { expect, test } from '@playwright/test';

import { card, column, gotoHydrated } from './support/board';
import { BOARDS, authFile } from './support/seed';

/** The app-wide connection banner — the app's own offline signal. */
const banner = (page: import('@playwright/test').Page) =>
  page.locator('div[role="status"]').filter({ hasText: 'will sync when you reconnect' });

/** The queue panel — a named dialog the banner's button opens. */
const panel = (page: import('@playwright/test').Page) =>
  page.getByRole('dialog', { name: 'Queued changes' });

test('offline: the banner opens the queue panel, and a cancelled change never arrives', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const cardName = `E2E queue panel ${run}`;
  const boardUrl = `/b/${BOARDS.roadmap}`;

  // The journey owns its network condition — no service worker.
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();

  await test.step('load the seeded board online first', async () => {
    await gotoHydrated(page, boardUrl);
    await expect(column(page, 'To do')).toBeVisible();
  });

  await test.step('go offline and queue one change', async () => {
    await context.setOffline(true);
    // The browser's own offline verdict flips the banner at once — and
    // with an empty queue it stays the passive chip (#258: nothing to
    // show, nothing to open).
    await expect(banner(page)).toHaveText(/Offline — changes will sync when you reconnect/);
    const todo = column(page, 'To do');
    await todo.getByRole('button', { name: '+ Add card' }).click();
    await todo.getByPlaceholder('Card title…').fill(cardName);
    await todo.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(card(page, cardName).getByText('Syncing')).toBeVisible();
    // The parked record makes the banner the panel's entry.
    await expect(banner(page)).toHaveText(/Offline — 1 change will sync when you reconnect/);
  });

  await test.step('the banner is the entry: the panel lists the change, waiting', async () => {
    await banner(page).getByRole('button').click();
    await expect(panel(page)).toBeVisible();
    // The record's own enqueue-time sentence, and its state as a word.
    await expect(panel(page).getByText(`Add card “${cardName}” to “To do”`)).toBeVisible();
    await expect(panel(page).getByText('Waiting')).toBeVisible();
  });

  await test.step('cancel it — the panel closes, the board reverts', async () => {
    await panel(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    // The emptied queue closes the panel and un-entries the banner.
    await expect(panel(page)).toBeHidden();
    await expect(banner(page)).toHaveText(/Offline — changes will sync when you reconnect/);
    // The optimistic create is reverted on the live board with its
    // record — the held op dies with it.
    await expect(card(page, cardName)).toHaveCount(0);
  });

  await test.step('reconnect: nothing sends, the change never arrived', async () => {
    await context.setOffline(false);
    // The app's own verdict says the connection is back — the drainer
    // found an empty queue and sent nothing.
    await expect(banner(page)).toBeHidden({ timeout: 15_000 });
    // A FRESH context (no device cache, no optimistic state) renders
    // the board from the server: the cancelled create left no trace.
    const verify = await browser.newContext({
      storageState: authFile('owner'),
      serviceWorkers: 'block',
    });
    const other = await verify.newPage();
    await other.goto(boardUrl);
    await expect(column(other, 'To do')).toBeVisible({ timeout: 25_000 });
    await expect(other.getByText(cardName, { exact: true })).toHaveCount(0);
    await verify.close();
  });

  await context.close();
});
