// O3: a lost reply (card #257): the connection drops after the server
// wrote the change and before the answer arrives, and the app is closed.
// It cannot tell that from a request that never left, so the next page
// sends it again — and the server must answer with the row it already
// made (the client_op unique indexes, ADR-0025). Proven per create kind:
// a list, a card comment, a board chat message.
import { expect, test, type BrowserContext, type Page } from './support/test';

import { card, column, gotoHydrated, liveBoard, scrollToCard, BOARDS_PATH } from './support/board';
import { BOARDS, authFile } from './support/seed';

/** How many changes are still waiting in the device's queue. */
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

/**
 * Make a change whose first send reaches the server and loses its reply
 * with the connection; close the page; come back online on the dashboard
 * and let the app-wide drainer send it again.
 */
async function loseTheReply(
  context: BrowserContext,
  marker: string,
  boardUrl: string,
  change: (page: Page) => Promise<void>,
): Promise<void> {
  let sent = 0;
  let dropped = false;
  await context.route('**/_server/**', async (route) => {
    if (!route.request().postData()?.includes(marker)) return route.fallback();
    sent += 1;
    if (sent > 1) return route.fallback();
    const reply = await route.fetch();
    expect(reply.ok()).toBe(true);
    await context.setOffline(true);
    await route.abort('connectionfailed');
    dropped = true;
  });

  const page = await context.newPage();
  await gotoHydrated(page, boardUrl);
  await change(page);
  await expect.poll(() => dropped, { timeout: 15_000 }).toBe(true);
  await expect.poll(() => queuedCount(page)).toBe(1);
  await page.close();

  await context.setOffline(false);
  const dash = await context.newPage();
  await dash.goto(BOARDS_PATH);
  await expect.poll(() => queuedCount(dash), { timeout: 60_000 }).toBe(0);
  expect(sent, 'the change was sent again').toBeGreaterThan(1);
  await dash.close();
}

test('a create whose reply is lost is sent again and lands once', async ({ browser }) => {
  test.setTimeout(240_000);
  const run = Date.now().toString(36);
  const listName = `E2E lost list ${run}`;
  const commentBody = `E2E lost comment ${run}`;
  const chatBody = `E2E lost chat ${run}`;
  const cardTitle = `E2E lost-reply card ${run}`;
  const boardUrl = `/b/${BOARDS.roadmap}`;

  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  // A dropped connection takes the live echo with it: without this the
  // board hears about its own write over realtime and never re-sends.
  await context.routeWebSocket(/\/realtime\//, () => {});

  const setup = await context.newPage();
  await gotoHydrated(setup, boardUrl);
  const todo = column(setup, 'To do');
  await todo.getByRole('button', { name: '+ Add card' }).click();
  await todo.getByPlaceholder('Card title…').fill(cardTitle);
  await todo.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(card(setup, cardTitle).getByText('Syncing')).toHaveCount(0, { timeout: 15_000 });
  await setup.close();

  await test.step('a list', () =>
    loseTheReply(context, listName, boardUrl, async (page) => {
      await page.getByRole('button', { name: '+ Add list' }).click();
      await page.getByPlaceholder('List name…').fill(listName);
      await page.getByRole('button', { name: 'Add list', exact: true }).click();
    }));

  await test.step('a card comment', () =>
    loseTheReply(context, commentBody, boardUrl, async (page) => {
      const drawer = page.getByRole('complementary');
      // The card sits at the end of the windowed column (#139) — bring
      // it into the rendered range before opening the drawer.
      await scrollToCard(page, cardTitle);
      await card(page, cardTitle).click();
      await drawer.getByRole('tab', { name: /Comments/ }).click();
      const composer = drawer.locator(
        '[data-placeholder="Write a comment… markdown, @ to mention, # to cite a card"]',
      );
      await composer.click();
      await composer.fill(commentBody);
      await drawer.getByRole('button', { name: 'Send', exact: true }).click();
    }));

  await test.step('a board chat message', () =>
    loseTheReply(context, chatBody, boardUrl, async (page) => {
      await liveBoard(page).getByTitle('Board chat').click();
      const composer = page.locator(
        '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
      );
      await composer.click();
      await composer.fill(chatBody);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
    }));

  // A fresh context reads only the server: one of each.
  await test.step('each landed exactly once', async () => {
    const verify = await browser.newContext({
      storageState: authFile('owner'),
      serviceWorkers: 'block',
    });
    const other = await verify.newPage();
    await other.goto(boardUrl);
    await expect(column(other, listName)).toHaveCount(1, { timeout: 25_000 });
    const drawer = other.getByRole('complementary');
    // The created card sits at the windowed column's end (#139).
    await scrollToCard(other, cardTitle);
    await card(other, cardTitle).click();
    await drawer.getByRole('tab', { name: /Comments/ }).click();
    await expect(drawer.locator('[data-comment-id]').filter({ hasText: commentBody })).toHaveCount(
      1,
      { timeout: 15_000 },
    );
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await liveBoard(other).getByTitle('Board chat').click();
    await expect(other.locator('[data-msg-id]').filter({ hasText: chatBody })).toHaveCount(1, {
      timeout: 15_000,
    });
    await verify.close();
  });

  await context.close();
});
