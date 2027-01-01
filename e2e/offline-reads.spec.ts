// #149's offline-reads walkthrough: every cache-backed read surface —
// card drawer, board chat, comments, the timeline's last (newest) page,
// the roster, the search page's saved filter data and the notification
// list — paints again offline, and nothing lies about it: zero
// successful network calls across the whole offline leg, no failure
// toasts on reads, and no raw transport text anywhere.
//
// The reads are CACHE-backed (IndexedDB/localStorage through
// cachedStream and the entity store), not service-worker-backed: the
// context blocks service workers (this file's journeys navigate
// client-side only), so every surface that paints offline does so
// because the device saved it. Each surface is VIEWED online first —
// the same "viewed while online, read again offline" contract
// offline-history.spec pins for the conversation surfaces — and every
// route module the offline leg needs is loaded during the online warm
// chain (board → dashboard → search → members), so offline navigation
// only walks code the browser already holds.
//
// Nothing is written offline (no outbox rows, no seen marks): the walk
// opens and reads, and leaves the seed as it found it.
import { expect, test, type Page, type Request } from './support/test';

import {
  card,
  gotoHydrated,
  liveBoard,
  openFromHome,
  openInWorkspace,
  workspaceCrumb,
} from './support/board';
import { authFile, BOARDS, WORKSPACE_ALPHA } from './support/seed';

/** Nothing a network failure could legitimately print. */
const LEAKAGE = /TypeError|Failed to fetch|Load failed|Uncaught Client Exception/i;
/** Failure toasts are write failures — a read must never raise one. */
const FAILURE_TOAST = /Couldn’t /;

/** The device's workspace choice (j0's pattern): Alpha current. */
async function choseWorkspace(context: import('@playwright/test').BrowserContext): Promise<void> {
  await context.addCookies([
    { name: 'ob_ws', value: WORKSPACE_ALPHA, url: 'http://localhost:3000', sameSite: 'Lax' },
  ]);
}

async function expectNoLeakage(page: Page): Promise<void> {
  const body = await page.evaluate(() => document.body.innerText);
  expect(body, 'no raw transport or crash text').not.toMatch(LEAKAGE);
}

/** Search from anywhere: its key, which works offline like the page. */
async function openSearch(page: Page): Promise<void> {
  await page.keyboard.press('/');
  await expect(page).toHaveURL(/\/search/);
}

test('offline reads: every cache-backed surface paints from the device, and nothing lies about it', async ({
  browser,
}) => {
  // Seven surfaces, two legs, client-side navigation throughout.
  test.setTimeout(240_000);
  const context = await browser.newContext({
    storageState: authFile('member'),
    serviceWorkers: 'block',
  });
  await choseWorkspace(context);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);

  // ── warm leg (online): view every surface once so the device saves it ──
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(card(page, 'Seed card 1')).toBeVisible();

  // The card drawer: comments paint (chat tab), then the timeline's
  // newest page paints (settings tab — the tab that owns the engine).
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

  // Board chat.
  await liveBoard(page).getByTitle('Board chat').click();
  await expect(page.getByText('Kicking off the roadmap board.')).toBeVisible();
  await page.getByRole('complementary').getByTitle('Close').click();

  // Dashboard → search (its filter data shares ws-detail with the
  // roster) → members. All four route modules the offline leg walks
  // are loaded by the end of this chain.
  await workspaceCrumb(page).click();
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
  await openSearch(page);
  await expect(page.getByRole('searchbox', { name: 'Search cards' })).toBeEnabled();
  // By way of Home, so its page is on this device too.
  await openFromHome(page, 'Seed Alpha');
  await openInWorkspace(page, 'People');
  await expect(page.getByRole('heading', { name: 'People' })).toBeVisible();
  await expect(page.getByRole('main').getByText('Olivia Owner')).toBeVisible();

  // ── the offline leg: zero successful network calls from here on ──────
  // Only requests SENT after the cut count. The members page's own read
  // may still be on its way when the network goes, and its answer
  // landing afterwards says nothing about the offline app.
  await context.setOffline(true);
  const sentOffline = new Set<Request>();
  page.on('request', (request) => sentOffline.add(request));
  const succeeded: string[] = [];
  page.on('response', (res) => {
    if (sentOffline.has(res.request()) && res.status() < 400) {
      succeeded.push(`${res.status()} ${res.url()}`);
    }
  });

  await test.step('roster: the members page keeps its rows', async () => {
    await expect(page.getByRole('main').getByText('Olivia Owner')).toBeVisible();
    await expectNoLeakage(page);
  });

  await test.step('dashboard: the saved board list reads back', async () => {
    await openFromHome(page, 'Seed Alpha');
    await expect(page.getByPlaceholder('Search boards…')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(`a[href$="/b/${BOARDS.roadmap}"]`).first()).toBeVisible();
    await expectNoLeakage(page);
  });

  await test.step('search: the saved filter data reads back, the page says it is offline', async () => {
    await openSearch(page);
    const input = page.getByRole('searchbox', { name: 'Search cards' });
    await expect(input).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText('Offline: searching the cards saved on this device.'),
    ).toBeVisible();
    // The filter buttons' people/tags/boards come from the cached roster:
    // the saved tag list answers offline.
    await page.getByRole('button', { name: 'Tag', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'perf' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expectNoLeakage(page);
  });

  await test.step('board: the saved snapshot paints, with its last-synced time', async () => {
    await openFromHome(page, 'Seed Alpha');
    await expect(page.getByPlaceholder('Search boards…')).toBeVisible({ timeout: 15_000 });
    await page.locator(`a[href$="/b/${BOARDS.roadmap}"]`).first().click();
    await expect(card(page, 'Seed card 1')).toBeVisible({ timeout: 15_000 });
    // "Last synced" shown offline (#149): the header chip stamps the
    // watermark this device saved on the warm visit. The stamp shares
    // the synced span — "Synced HH:MM" online, "Last synced HH:MM"
    // beside the offline pill — so match the shared tail.
    await expect(page.getByText(/ynced \d{1,2}:\d{2}/).first()).toBeVisible();
    await expectNoLeakage(page);
  });

  await test.step('card drawer: title, comments and the timeline last page read back', async () => {
    await card(page, 'Seed card 1').click();
    await expect(page.getByText('Seed card 1').first()).toBeVisible();
    await page
      .getByRole('complementary')
      .getByRole('tab', { name: /Comments/ })
      .click();
    await expect(page.getByText('What is the scope here?')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Comments need a connection')).toBeHidden();
    await drawer.getByRole('tab', { name: 'Activity' }).click();
    await expect(page.locator('ol.orb-timeline li').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Activity needs a connection')).toBeHidden();
    await page.keyboard.press('Escape');
    await expectNoLeakage(page);
  });

  await test.step('board chat: the viewed history reads back', async () => {
    await liveBoard(page).getByTitle('Board chat').click();
    await expect(page.getByText('Kicking off the roadmap board.')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('Messages need a connection')).toBeHidden();
    await page.getByRole('complementary').getByTitle('Close').click();
    await expectNoLeakage(page);
  });

  await test.step('notification list: the saved inbox reads back', async () => {
    await page.getByTitle('Notifications').click();
    // Which rows are unread is shared session state (other journeys
    // mark rows read server-side, and the read state rides the cached
    // row) — what this surface promises offline is the SAVED LIST
    // itself, unread and read rows alike.
    // The panel opens on Unread; All holds the whole saved list.
    await page.getByRole('button', { name: 'All', exact: true }).click();
    const list = page.getByRole('banner').locator('ul');
    await expect(list).toBeVisible({ timeout: 15_000 });
    await expect(list.getByRole('listitem').first()).toBeVisible();
    // The bell panel closes on its own Escape handler (the drawer and
    // the chat panel are already closed — no other surface claims it).
    await page.keyboard.press('Escape');
    await expectNoLeakage(page);
  });

  // The whole offline leg made zero successful network calls, and no
  // read raised a failure toast — the surfaces read the device, and
  // nothing pretended otherwise.
  expect(succeeded, 'successful network calls during the offline leg').toEqual([]);
  await expect(page.getByText(FAILURE_TOAST)).toHaveCount(0);

  await context.close();
});
