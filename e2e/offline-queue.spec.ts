// O2: the offline queue (card #256): every queueable action — a card
// create, its rename, a list create, a card comment, a board chat
// message — parks durably when the browser goes offline, and the
// APP-WIDE drainer (mounted at the app root, not the board route)
// sends them exactly once when a new page comes back online on the
// DASHBOARD. The board itself is never opened again in that context:
// the queue is drained by the app, not by the board page.
//
// The journey owns its context with the service worker blocked (the
// net-matrix pattern): while offline, the SW's synthetic responses
// turn network failures into app errors, which crash the open board
// to the offline status page — the queue's durability does not need
// the SW (IndexedDB is the store), and the SW's shell is offline.spec's
// slice.
//
// A fresh context (no device cache, no optimistic state) proves every
// change landed on the server, exactly once — no double create, no
// duplicate comment, no duplicate chat message.
import { expect, test } from '@playwright/test';

import { card, column, gotoHydrated, liveBoard } from './support/board';
import { BOARDS, authFile } from './support/seed';

/** The app-wide connection banner — the app's own offline signal. */
const banner = (page: import('@playwright/test').Page) =>
  page.locator('div[role="status"]').filter({ hasText: 'will sync when you reconnect' });

/** How many changes are still waiting in the device's queue. */
const queuedCount = (page: import('@playwright/test').Page) =>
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

/** The state of each change still on the device. */
const queuedStates = (page: import('@playwright/test').Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('orbit-outbox');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction('ops').objectStore('ops').getAll();
          all.onsuccess = () =>
            resolve(all.result.map((row: { state?: string }) => row.state ?? 'waiting'));
          all.onerror = () => reject(all.error);
        };
      }),
  );

test('offline changes queue, and a dashboard page drains them exactly once', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const offlineCard = `E2E offline card ${run}`;
  const renamed = `${offlineCard} (renamed)`;
  const listName = `E2E offline list ${run}`;
  const commentBody = `E2E offline comment ${run}`;
  const chatBody = `E2E offline chat ${run}`;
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

  await test.step('go offline: every queueable change parks as pending', async () => {
    await context.setOffline(true);
    // The browser's own offline verdict flips the banner at once — the
    // app's signal that the offline transition (and its re-render) is
    // done, before any write is made.
    await expect(banner(page)).toHaveText(/Offline — changes will sync when you reconnect/);
    const todo = column(page, 'To do');

    // A card create.
    await todo.getByRole('button', { name: '+ Add card' }).click();
    await todo.getByPlaceholder('Card title…').fill(offlineCard);
    await todo.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(card(page, offlineCard).getByText('Syncing')).toBeVisible();

    // Its rename, a comment on it (the card drawer).
    const drawer = page.getByRole('complementary');
    await card(page, offlineCard).click();
    await drawer.getByRole('button', { name: '⚙ Settings' }).click();
    const titleInput = drawer
      .getByText('Title', { exact: true })
      .locator('..')
      .getByRole('textbox');
    await titleInput.fill(renamed);
    await titleInput.press('Enter');
    await drawer.getByRole('button', { name: /Chat ·/ }).click();
    await expect(drawer.getByText('Offline — your comment will send')).toBeVisible();
    const composer = drawer.locator(
      '[data-placeholder="Write a comment… markdown, @ to mention, # to cite a card"]',
    );
    await composer.click();
    await composer.fill(commentBody);
    await drawer.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(
      drawer.locator('[data-comment-id]').filter({ hasText: commentBody }),
    ).toBeVisible();
    await drawer.getByRole('button', { name: '×' }).click();
    await expect(card(page, renamed).getByText('Syncing')).toBeVisible();

    // A list create.
    await page.getByRole('button', { name: '+ Add list' }).click();
    await page.getByPlaceholder('List name…').fill(listName);
    await page.getByRole('button', { name: 'Add list', exact: true }).click();
    await expect(column(page, listName)).toBeVisible();

    // A board chat message.
    await liveBoard(page).getByTitle('Board chat').click();
    const chatComposer = page.locator(
      '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
    );
    await chatComposer.click();
    await chatComposer.fill(chatBody);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('[data-msg-id]').filter({ hasText: chatBody })).toBeVisible();
  });

  // All five changes are on the device before the page goes away: the
  // write is asynchronous, and a script closes faster than a person.
  await expect.poll(() => queuedCount(page)).toBe(5);

  await test.step('close the board page; a DASHBOARD page comes back online', async () => {
    await page.close();
    await context.setOffline(false);
    const dash = await context.newPage();
    await dash.goto('/');
    // The boards list renders — the app is up, the board is NOT open,
    // and the app-wide drainer owns the queue from here.
    await expect(dash.getByRole('link', { name: /roadmap/i })).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => queuedCount(dash), { timeout: 40_000 }).toBe(0);
    await dash.close();
  });

  // The writes are durable server-side: a FRESH context (no device
  // cache, no service worker, no optimistic state) renders the board
  // from the server — every offline change is there, exactly once.
  await test.step('every change landed exactly once', async () => {
    const verify = await browser.newContext({
      storageState: authFile('owner'),
      serviceWorkers: 'block',
    });
    const other = await verify.newPage();
    await other.goto(boardUrl);
    const todo = column(other, 'To do');
    await expect(card(todo, renamed)).toBeVisible({ timeout: 25_000 });
    // The create landed once (the original title is gone — the rename
    // won), and the card is not duplicated.
    await expect(other.getByText(offlineCard, { exact: true })).toHaveCount(0);
    await expect(other.getByText(renamed, { exact: true })).toHaveCount(1);
    // The list create landed once.
    await expect(column(other, listName)).toBeVisible();

    // The comment landed once.
    const drawer = other.getByRole('complementary');
    await card(other, renamed).click();
    await expect(drawer.locator('[data-comment-id]').filter({ hasText: commentBody })).toHaveCount(
      1,
      { timeout: 15_000 },
    );

    // The chat message landed once. The drawer covers the board header.
    await drawer.getByRole('button', { name: '×' }).click();
    await liveBoard(other).getByTitle('Board chat').click();
    await expect(other.locator('[data-msg-id]').filter({ hasText: chatBody })).toHaveCount(1, {
      timeout: 15_000,
    });
    await verify.close();
  });

  await context.close();
});

// #257 — the maintainer's rule: when a teammate changed it meanwhile,
// theirs stays and the queued change waits to be asked about, even when
// the page stayed open the whole time.
test('a card a teammate renamed meanwhile keeps their name', async ({ browser }) => {
  const run = Date.now().toString(36);
  const title = `E2E conflict ${run}`;
  const mine = `${title} (mine)`;
  const theirs = `${title} (theirs)`;
  const boardUrl = `/b/${BOARDS.roadmap}`;
  const open = async (role: 'owner' | 'admin') => {
    const context = await browser.newContext({
      storageState: authFile(role),
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await gotoHydrated(page, boardUrl);
    return { context, page };
  };
  const rename = async (page: import('@playwright/test').Page, from: string, to: string) => {
    const drawer = page.getByRole('complementary');
    await card(page, from).click();
    await drawer.getByRole('button', { name: '⚙ Settings' }).click();
    const input = drawer.getByText('Title', { exact: true }).locator('..').getByRole('textbox');
    await input.fill(to);
    await input.press('Enter');
    await drawer.getByRole('button', { name: '×' }).click();
  };

  const me = await open('owner');
  const todo = column(me.page, 'To do');
  await todo.getByRole('button', { name: '+ Add card' }).click();
  await todo.getByPlaceholder('Card title…').fill(title);
  await todo.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(card(me.page, title).getByText('Syncing')).toHaveCount(0);

  await me.context.setOffline(true);
  await expect(banner(me.page)).toBeVisible();
  await rename(me.page, title, mine);

  const mate = await open('admin');
  await rename(mate.page, title, theirs);
  await expect(card(mate.page, theirs).getByText('Syncing')).toHaveCount(0);

  await me.context.setOffline(false);
  await expect.poll(() => queuedStates(me.page), { timeout: 40_000 }).toEqual(['conflict']);
  await mate.page.reload();
  await expect(card(mate.page, theirs)).toBeVisible();
  await me.context.close();
  await mate.context.close();
});
