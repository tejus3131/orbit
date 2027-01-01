// #260's offline-history journey: the three conversation surfaces — a
// card's comments, the board chat, the card's activity — never say
// "no comments / no messages / no history" for what this device never
// loaded. Viewed history paints again offline (even after a full
// reload, from the same user-scoped cache every surface writes through
// cachedStream), never-viewed history says it needs a connection, and
// reconnecting loads the real thing without a reload.
//
// The roadmap board is the VIEWED surface (its chat, Seed card 1's
// comments and that card's activity are seen online first);
// Announcements is the NEVER-viewed one — its board is opened online
// (offline card clicks need the board's own saved snapshot) but its
// chat and its card are never touched, so nothing of them is cached.
// Both sides have real history waiting: roadmap's chat and card 1's
// comments are seeded, and Announcements' card 1 has one seeded
// comment — so the reconnect half proves real rows arrive, not just a
// re-render of the honest-empty face.
import { expect, test, type Browser, type BrowserContext, type Page } from './support/test';

import {
  BOARDS_PATH,
  card,
  gotoHydrated,
  liveBoard,
  openHome,
  workspaceCrumb,
} from './support/board';
import { authFile, BOARDS, WORKSPACE_ALPHA } from './support/seed';

/** The side panel (board chat/settings) closes on its × button, not
 *  Escape — that key belongs to the card drawer alone. */
async function closeSidePanel(page: Page): Promise<void> {
  await page.getByRole('complementary').getByTitle('Close').click();
}

/** #260's honest faces — each surface's "this isn't saved here" text. */
const COMMENTS_OFFLINE = 'Comments need a connection';
const MESSAGES_OFFLINE = 'Messages need a connection';
const ACTIVITY_OFFLINE = 'Activity needs a connection';
/** The untrue faces these must replace offline. */
const NO_COMMENTS = 'No comments yet';
const NO_MESSAGES = 'No messages yet';
/** What stands where the comments composer was (ADR-0026). */
const COMMENT_NOTE = /You’re offline\. You can read/;

/** Nothing a network failure could legitimately print. */
const LEAKAGE = /TypeError|Failed to fetch|Load failed|Uncaught Client Exception/i;

/** The device's workspace choice (j0's pattern): Alpha current. */
async function choseWorkspace(context: BrowserContext): Promise<void> {
  await context.addCookies([
    { name: 'ob_ws', value: WORKSPACE_ALPHA, url: 'http://localhost:3000', sameSite: 'Lax' },
  ]);
}

/** A fresh signed-in context that allows the service worker — the
 * offline full loads need its shell fallback and precached chunks. */
async function context(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    storageState: authFile('member'),
    serviceWorkers: 'allow',
  });
  await choseWorkspace(ctx);
  return ctx;
}

/** Warm the service worker (offline-predownload's dance): wait for
 * install + activation, then reload so the page comes under its
 * control (a page that loaded before activation never does). */
async function warmServiceWorker(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          return reg?.active?.state === 'activated';
        }),
      { timeout: 25_000 },
    )
    .toBe(true);
  await expect(async () => {
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  }).toPass({ timeout: 30_000 });
}

/** Make the predownload (#259) run again and wait until `boardId`'s
 * snapshot is on the device. It saves boards, never their chat or card
 * history — the one way to hold a board whose conversation was never
 * fetched (opening it online saves the chat in the background). */
async function predownloaded(page: Page, boardId: string): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('orbit-cache');
        request.onerror = () => resolve();
        request.onsuccess = () => {
          const tx = request.result.transaction('entries', 'readwrite');
          const keys = tx.objectStore('entries').getAllKeys();
          keys.onsuccess = () => {
            for (const key of keys.result) {
              if (String(key).endsWith(':predownload:last-run')) {
                tx.objectStore('entries').delete(key);
              }
            }
          };
          tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
        };
      }),
  );
  await gotoHydrated(page, BOARDS_PATH);
  await expect
    .poll(
      () =>
        page.evaluate(
          (suffix) =>
            new Promise<boolean>((resolve) => {
              const request = indexedDB.open('orbit-cache');
              request.onerror = () => resolve(false);
              request.onsuccess = () => {
                const keys = request.result
                  .transaction('entries')
                  .objectStore('entries')
                  .getAllKeys();
                keys.onsuccess = () => {
                  request.result.close();
                  resolve(keys.result.some((key) => String(key).endsWith(suffix)));
                };
              };
            }),
          `:board:${boardId}`,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
}

async function expectNoLeakage(page: Page): Promise<void> {
  const body = await page.evaluate(() => document.body.innerText);
  expect(body, 'no raw transport or crash text').not.toMatch(LEAKAGE);
}

test('conversation history: viewed stays readable offline, unsaved says why, reconnect fills it', async ({
  browser,
}) => {
  // The journey is long by construction (a SW warm-up, four full loads,
  // offline waits at each surface and two reconnect windows) — the 60s
  // default fits the single-surface journeys, not this one.
  test.setTimeout(240_000);
  const ctx = await context(browser);
  const page = await ctx.newPage();

  // ── online: view the roadmap's history — the board chat, a card's
  // comments, and that card's activity. cachedStream saves each page as
  // it streams, so this is the "viewed while online" half of the
  // contract; the settings tab must actually paint a row, because the
  // activity stream only fetches while that tab is open.
  await openHome(page);
  await warmServiceWorker(page);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(card(page, 'Seed card 1')).toBeVisible();
  await liveBoard(page).getByTitle('Board chat').click();
  await expect(page.getByText('Kicking off the roadmap board.')).toBeVisible();
  await closeSidePanel(page);

  const drawer = page.getByRole('complementary');
  await card(page, 'Seed card 1').click();
  await expect(drawer).toBeVisible();
  await page
    .getByRole('complementary')
    .getByRole('tab', { name: /Comments/ })
    .click();
  await expect(page.getByText('What is the scope here?')).toBeVisible();
  await drawer.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.locator('ol.orb-timeline li').first()).toBeVisible();
  await page.keyboard.press('Escape');

  // Announcements is never opened: the predownload keeps its board on
  // the device (so it can be opened offline), but nothing ever fetches
  // its chat or its cards' history.
  await predownloaded(page, BOARDS.announcements);

  // ── offline, a FULL reload of the viewed board: the saved history
  // paints again — comments, chat and activity, no "needs a connection".
  await ctx.setOffline(true);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`).catch(() => {});
  await expect(card(page, 'Seed card 1')).toBeVisible({ timeout: 15_000 });

  await liveBoard(page).getByTitle('Board chat').click();
  await expect(page.getByText('Kicking off the roadmap board.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(MESSAGES_OFFLINE)).toBeHidden();
  await closeSidePanel(page);

  await card(page, 'Seed card 1').click();
  await page
    .getByRole('complementary')
    .getByRole('tab', { name: /Comments/ })
    .click();
  await expect(page.getByText('What is the scope here?')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(COMMENTS_OFFLINE)).toBeHidden();
  // No composer offline: the note says why.
  await expect(page.getByText(COMMENT_NOTE)).toBeVisible();
  // The server-bound controls wait for a connection: no "Load
  // earlier", no editing or deleting a saved row.
  await expect(page.getByRole('button', { name: '↑ Load earlier' })).toBeHidden();
  const menu = page.locator('[data-pointer-menu]');
  await page.locator('.orb-bubble').last().click({ button: 'right' });
  await expect(menu.getByText('Copy text', { exact: true })).toBeVisible();
  await expect(menu.getByText('Reply', { exact: true })).toHaveCount(0);
  await expect(menu.getByText('Edit', { exact: true })).toHaveCount(0);
  await expect(menu.getByText('Delete', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await drawer.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.locator('ol.orb-timeline li').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(ACTIVITY_OFFLINE)).toBeHidden();
  await page.keyboard.press('Escape');

  // ── offline, the NEVER-viewed surfaces: each says it needs a
  // connection instead of the untrue empty faces.
  await workspaceCrumb(page).click();
  await page.locator(`a[href$="/b/${BOARDS.announcements}"]`).first().click();
  await expect(card(page, 'Seed card 1')).toBeVisible({ timeout: 15_000 });

  await liveBoard(page).getByTitle('Board chat').click();
  await expect(page.getByText(MESSAGES_OFFLINE)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(NO_MESSAGES)).toBeHidden();
  await closeSidePanel(page);

  await card(page, 'Seed card 1').click();
  await page
    .getByRole('complementary')
    .getByRole('tab', { name: /Comments/ })
    .click();
  await expect(page.getByText(COMMENTS_OFFLINE)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(NO_COMMENTS)).toBeHidden();
  await expectNoLeakage(page);
  await drawer.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.getByText(ACTIVITY_OFFLINE)).toBeVisible({ timeout: 15_000 });
  await expectNoLeakage(page);

  // ── reconnect with the drawer still open: the real history loads
  // itself — no reload (#260's re-pull of a source that never
  // delivered). The activity fills the open settings tab, the comments
  // fill under the chat tab, and the never-viewed chat answers with
  // its honest empty face now that the server replied.
  await ctx.setOffline(false);
  await expect(page.locator('ol.orb-timeline li').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(ACTIVITY_OFFLINE)).toBeHidden();
  await drawer.getByRole('tab', { name: /Comments/ }).click();
  await expect(page.getByText('Read and acknowledged.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(COMMENTS_OFFLINE)).toBeHidden();
  await expectNoLeakage(page);
  await page.keyboard.press('Escape');

  await liveBoard(page).getByTitle('Board chat').click();
  await expect(page.getByText(NO_MESSAGES)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(MESSAGES_OFFLINE)).toBeHidden();
  await expectNoLeakage(page);
  await closeSidePanel(page);
  await ctx.close();
});
