// #259's predownload journey: a signed-in session quietly saves the
// workspace screens, the boards list, the inbox and the boards
// themselves while online — so a board the journey NEVER opened and a
// workspace screen it NEVER visited still paint after the connection
// drops. That pair is the card's whole contract: the saved keys are
// the ones the open paths read (no second path), so the offline opens
// go through exactly the #254/#255 machinery the foundation journeys
// hold. The predownload is throttled per user by a marker in the
// user-scoped cache, so the journey wipes that marker before its one
// load that must run it — otherwise an earlier interrupted run would
// leave the throttle engaged over a half-empty cache.
import { expect, test, type Browser, type BrowserContext, type Page } from './support/test';

import { column, gotoHydrated, openHome, BOARDS_PATH } from './support/board';
import { authFile, BOARDS, ROLES, WORKSPACE_ALPHA } from './support/seed';

/** The device's workspace choice (j0's pattern): the ob_ws cookie makes
 *  Alpha current so the dashboard lists its boards. */
async function choseWorkspace(context: BrowserContext): Promise<void> {
  await context.addCookies([
    { name: 'ob_ws', value: WORKSPACE_ALPHA, url: 'http://localhost:3000', sameSite: 'Lax' },
  ]);
}

/** A fresh signed-in context that allows the service worker — the
 *  offline loads need its shell fallback and precached chunks. */
async function context(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    storageState: authFile('member'),
    serviceWorkers: 'allow',
  });
  await choseWorkspace(ctx);
  return ctx;
}

/** Warm the service worker: wait for install + activation, then reload
 *  so the page comes under its control (a page that loaded before
 *  activation never does — the worker never claims). */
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

/** The cache keys as strings (boardListSaved's dance, generalized). */
async function cacheKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const request = indexedDB.open('orbit-cache');
        request.onerror = () => resolve([]);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('entries')) return resolve([]);
          const keys = db.transaction('entries').objectStore('entries').getAllKeys();
          keys.onsuccess = () => {
            db.close();
            resolve(keys.result.map(String));
          };
        };
      }),
  );
}

/** Drop the per-user throttle marker: the load that follows must run
 *  the predownload from scratch, whatever an earlier run on this
 *  device recorded. */
async function clearThrottleMarker(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('orbit-cache');
        request.onerror = () => resolve();
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('entries')) return resolve();
          const tx = db.transaction('entries', 'readwrite');
          const keys = tx.objectStore('entries').getAllKeys();
          keys.onsuccess = () => {
            for (const key of keys.result) {
              if (String(key).endsWith(':predownload:last-run')) {
                tx.objectStore('entries').delete(key);
              }
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = tx.onabort = () => resolve();
        };
      }),
  );
}

/** Nothing a network failure could ever legitimately print. */
async function expectNoTransportLeakage(page: Page): Promise<void> {
  const body = await page.evaluate(() => document.body.innerText);
  expect(body, 'no raw transport text').not.toMatch(/TypeError|Failed to fetch|Load failed/i);
  expect(body, 'no framework crash face').not.toContain('Uncaught Client Exception');
}

/** The member's face in the nav: the avatar button's title. */
const avatarOf = (page: Page) =>
  page.locator('[data-you-menu]').and(page.getByTitle(ROLES.member.name));

test('the predownload saves a never-opened board and a never-visited screen; both open offline', async ({
  browser,
}) => {
  const ctx = await context(browser);
  const page = await ctx.newPage();
  // Online: the dashboard paints, and Announcements is LISTED (Mia has
  // explicit view access) but the journey never opens it — the whole
  // point. Only the predownload can put its cache key on the device.
  await openHome(page);
  await expect(avatarOf(page)).toBeVisible();
  await expect(page.locator(`a[href$="/b/${BOARDS.announcements}"]`).first()).toBeVisible();

  // The service worker first (its warm-up reloads the page, which would
  // interrupt a predownload mid-run), then the throttle wipe, then ONE
  // load whose predownload runs to completion.
  await warmServiceWorker(page);
  await clearThrottleMarker(page);
  await gotoHydrated(page, BOARDS_PATH);

  // The predownload's own keys: the never-opened board's snapshot (the
  // run's exclusive write — nothing else touches an unopened board) and
  // the workspace screens bundle the members page seeds from.
  await expect
    .poll(
      async () => {
        const keys = await cacheKeys(page);
        return (
          keys.some((key) => key.endsWith(`:board:${BOARDS.announcements}`)) &&
          keys.some((key) => key.endsWith(`:ws-detail:${WORKSPACE_ALPHA}`))
        );
      },
      { timeout: 30_000 },
    )
    .toBe(true);

  // Offline: a FULL load of the never-opened board — the SW's shell,
  // the saved identity, and the board's own seed from the predownload.
  await ctx.setOffline(true);
  await gotoHydrated(page, `/b/${BOARDS.announcements}`).catch(() => {});

  await expect(page.getByRole('banner').getByText('Announcements', { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(column(page, 'To do')).toBeVisible();
  await expect(avatarOf(page)).toBeVisible();
  // Saved data painted — not #255's "isn't saved" gate and not the
  // offline status page.
  await expect(page.getByText("This board isn't saved on this device")).toBeHidden();
  await expect(page.getByText("You're offline", { exact: true })).toBeHidden();
  await expectNoTransportLeakage(page);

  // Offline: a FULL load of the members screen the journey never
  // visited online — the roster seeds from the predownloaded
  // `ws-detail` bundle, the viewer herself in it.
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/people`).catch(() => {});

  await expect(page.getByRole('heading', { name: 'People' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(ROLES.member.email, { exact: true })).toBeVisible();
  await expect(avatarOf(page)).toBeVisible();
  await expect(page.getByText("You're offline", { exact: true })).toBeHidden();
  await expectNoTransportLeakage(page);
  await ctx.close();
});
