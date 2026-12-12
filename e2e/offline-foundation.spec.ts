// #254's offline foundation journeys: a device that has been online at
// least once keeps its identity, its saved reads and its cached boards
// through an offline RELOAD — the app paints signed-in saved data
// instead of the offline page, reconnecting refreshes every read in
// place (no signed-out flash, no manual reload), and signing out while
// offline signs the DEVICE out at once while a persisted pending flag
// ends the server session before anything else can use it once the
// network returns. The offline status page is only for a device with
// nothing saved (the never-signed-in arm, last journey).
//
// Every journey drives the browser's own offline (context.setOffline —
// the app sees the condition exactly as a dropped connection presents
// it) with the real service worker (`serviceWorkers: 'allow'`), because
// a full offline load is served by the SW's session-neutral shell —
// the surface under test (see offline.spec.ts for why the config
// blocks workers globally).
import { expect, test, type Browser, type BrowserContext, type Page } from './support/test';

import { signInWithMagicLink } from './support/auth';
import { boardListSaved, card, column, gotoHydrated, openHome, BOARDS_PATH } from './support/board';
import { dropMidSend } from './support/network';
import { authFile, BOARDS, ROLES, WORKSPACE_ALPHA } from './support/seed';

/** The device's workspace choice (j0's pattern): the ob_ws cookie makes
 * Alpha current so the dashboard lists its boards. */
async function choseWorkspace(context: BrowserContext): Promise<void> {
  await context.addCookies([
    { name: 'ob_ws', value: WORKSPACE_ALPHA, url: 'http://localhost:3000', sameSite: 'Lax' },
  ]);
}

/** A fresh signed-in context that allows the service worker — the
 * offline reload needs its shell fallback. */
async function context(browser: Browser, role: keyof typeof ROLES): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    storageState: authFile(role),
    serviceWorkers: 'allow',
  });
  await choseWorkspace(ctx);
  return ctx;
}

/** A session of the journey's own. Signing out revokes it, and the
 * seeded ones every other journey rides must survive. */
async function ownSession(browser: Browser, role: keyof typeof ROLES): Promise<BrowserContext> {
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  await signInWithMagicLink(page, ROLES[role].email);
  await expect(page.getByRole('button', { name: ROLES[role].name })).toBeVisible();
  await page.close();
  await choseWorkspace(ctx);
  return ctx;
}

/** Warm the service worker: wait for install + activation, then reload
 * so the page comes under its control (a page that loaded before
 * activation never does — the worker never claims). */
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
  // Under a loaded suite the first reload can start before the browser
  // hands the page to the new worker: reload until it does. The reload
  // keeps the CURRENT page — journeys warm from wherever they are
  // (the board journeys must stay on their board).
  await expect(async () => {
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  }).toPass({ timeout: 30_000 });
}

/** Nothing a network failure could ever legitimately print. */
async function expectNoTransportLeakage(page: Page): Promise<void> {
  const body = await page.evaluate(() => document.body.innerText);
  expect(body, 'no raw transport text').not.toMatch(/TypeError|Failed to fetch|Load failed/i);
  expect(body, 'no framework crash face').not.toContain('Uncaught Client Exception');
}

/** The member's face in the nav: the avatar button's title. */
// Scoped to the nav: the same title sits on card assignee faces.
const avatarOf = (page: Page) => page.getByRole('navigation').first().getByTitle(ROLES.member.name);
const signInLink = (page: Page) => page.getByRole('link', { name: 'Sign in', exact: true });
const roadmapLink = (page: Page) =>
  page.locator(`[data-boards] a[href="/w/${WORKSPACE_ALPHA}/b/${BOARDS.roadmap}"]`).first();

// ── J1: reload offline → saved data; reconnect → refresh in place ────────

test('offline reload paints saved data; reconnect refreshes it with no sign-in flash', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  // Warm online: the saved identity, the workspaces list and the boards
  // cache all land (every wrapped read saves its answer; the dashboard's
  // stream writes its list back), and one board visit warms its own
  // cache key — the "boards you've already opened keep working" arm.
  await openHome(page);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(column(page, 'To do')).toBeVisible();
  await openHome(page);
  await warmServiceWorker(page);
  await boardListSaved(page);
  await ctx.setOffline(true);
  // The full load is served by the SW's neutral shell; hydration runs
  // every read client-side, where the offline contract answers from
  // the saved copies (the boot identity seeds the cache's user scope,
  // so the board keys below read user-scoped from the first tick).
  await gotoHydrated(page, BOARDS_PATH).catch(() => {});

  await expect(roadmapLink(page)).toBeVisible({ timeout: 15_000 });
  await expect(avatarOf(page)).toBeVisible();
  // Saved content, not the offline page — and never the signed-out face.
  await expect(page.getByText("You're offline", { exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: /Sign in with a passkey/ })).toBeHidden();
  await expectNoTransportLeakage(page);

  // A client-side hop offline: the route chunk answers from the SW's
  // precache, the board paints from its warmed cache — no network.
  await roadmapLink(page).click();
  await expect(card(page, 'Seed card 1')).toBeVisible({ timeout: 15_000 });
  await expect(column(page, 'To do')).toBeVisible();

  // Reconnect: the page never reloads (the marker survives), the reads
  // refresh themselves in place, and no signed-out face ever flashes.
  await page.evaluate(() => {
    (globalThis as Record<string, unknown>).__no_reload_marker = 'kept';
  });
  await ctx.setOffline(false);
  await expect(card(page, 'Seed card 1')).toBeVisible({ timeout: 15_000 });
  await expect(column(page, 'To do')).toBeVisible();
  // The reads re-ran: the board's Offline chip is gone (status live
  // again) without a single reload.
  await expect(page.getByText('Offline', { exact: true })).toBeHidden({ timeout: 15_000 });
  await expect(signInLink(page)).toBeHidden();
  await expect(avatarOf(page)).toBeVisible();
  expect(
    await page.evaluate(() => (globalThis as Record<string, unknown>).__no_reload_marker),
  ).toBe('kept');
  await expectNoTransportLeakage(page);
  await ctx.close();
});

// ── J2: the board page survives a full offline load ────────────────────────

test('offline reload of a warm board paints the board from cache', async ({ browser }) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  // Warm the board online — the engine's snapshots write the board
  // cache ("boards you've already opened keep working").
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(column(page, 'To do')).toBeVisible();
  await warmServiceWorker(page);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(column(page, 'To do')).toBeVisible();
  await ctx.setOffline(true);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`).catch(() => {});

  // The full load hydrates the neutral shell, the identity and board
  // read answer from the saved copies — a seeded card proves the
  // snapshot painted, not just the chrome.
  await expect(page.getByRole('main').getByText('Roadmap', { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(card(page, 'Seed card 1')).toBeVisible({ timeout: 15_000 });
  await expect(column(page, 'To do')).toBeVisible();
  await expect(avatarOf(page)).toBeVisible();
  await expect(page.getByText("You're offline", { exact: true })).toBeHidden();
  await expectNoTransportLeakage(page);
  await ctx.close();
});

// ── J3: the profile survives a full offline load ───────────────────────────

test('offline reload of the profile paints the saved profile', async ({ browser }) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  // Warm: the identity and the tokens list save their answers.
  await gotoHydrated(page, '/home/profile');
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await warmServiceWorker(page);
  await ctx.setOffline(true);
  await gotoHydrated(page, '/home/profile').catch(() => {});

  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(ROLES.member.email)).toBeVisible();
  await expect(avatarOf(page)).toBeVisible();
  await expect(page.getByText("You're offline", { exact: true })).toBeHidden();
  await expectNoTransportLeakage(page);
  await ctx.close();
});

// ── J4: sign out while offline, nothing queued ─────────────────────────────

test('offline sign-out signs the device out at once; reconnect ends the server session', async ({
  browser,
}) => {
  const ctx = await ownSession(browser, 'member');
  const before = await ctx.storageState();
  const page = await ctx.newPage();
  await openHome(page);
  await warmServiceWorker(page);
  await ctx.setOffline(true);

  // Sign out from the menu. Nothing is queued, so no confirm dialog:
  // the device signs out locally, immediately.
  await avatarOf(page).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();

  // The signed-out face at once — offline, so home shows the offline
  // page (nothing can sign in anyway), but the NAV is signed out.
  await expect(signInLink(page)).toBeVisible({ timeout: 15_000 });
  await expect(avatarOf(page)).toBeHidden();
  // The pending flag keeps every read local: no request, no flash back.
  await expectNoTransportLeakage(page);

  // Reconnect: the pending flag ends the server session BEFORE any
  // read reuses it, then every read revalidates — the page stays
  // signed out and the offline gate lifts.
  await ctx.setOffline(false);
  await expect(signInLink(page)).toBeVisible({ timeout: 25_000 });
  await expect(avatarOf(page)).toBeHidden();
  await ctx.close();

  // Durable, not just local: a fresh context holding the OLD session
  // cookies finds them revoked — the server session really ended.
  const fresh = await browser.newContext({
    storageState: before,
    serviceWorkers: 'block',
  });
  const other = await fresh.newPage();
  await choseWorkspace(fresh);
  await openHome(other);
  await expect(
    other
      .getByRole('link', { name: 'Sign in again' })
      .or(other.getByRole('button', { name: /Sign in with a passkey/ })),
  ).toBeVisible();
  await fresh.close();
});

// ── J5: sign out while offline WITH unsent queued edits ────────────────────

test('offline sign-out with queued edits asks before losing them', async ({ browser }) => {
  const ctx = await ownSession(browser, 'owner');
  const page = await ctx.newPage();
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(column(page, 'To do')).toBeVisible();
  await warmServiceWorker(page);
  await dropMidSend(ctx, 'E2E offline signout card');

  // The connection dies while a quick-add is being sent — the op parks
  // in the durable outbox, visibly pending. Wait for the record
  // to be DURABLE (IndexedDB) before signing out: the confirm dialog's
  // count reads the durable store, and a badge that outran its write
  // would make "0 changes" a lie about real data loss.
  const todo = column(page, 'To do');
  await todo.getByRole('button', { name: '+ Add card' }).click();
  await todo.getByPlaceholder('Card title…').fill('E2E offline signout card');
  await todo.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(card(page, 'E2E offline signout card')).toBeVisible();
  await expect(card(page, 'E2E offline signout card').getByText('Syncing')).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open('orbit-outbox');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          return await new Promise<boolean>((resolve) => {
            const tx = db.transaction('ops', 'readonly');
            const request = tx.objectStore('ops').count();
            request.onsuccess = () => resolve(request.result > 0);
            tx.onerror = tx.onabort = () => resolve(false);
          });
        }),
      { timeout: 10_000 },
    )
    .toBe(true);

  // Sign out: the queued edit is user content about to be lost — the
  // dialog must say so, and accepting it signs the device out anyway.
  // Owner's avatar, scoped to the nav like avatarOf: the board's own
  // presence faces carry the same title.
  await page.getByRole('navigation').first().getByTitle(ROLES.owner.name).click();
  // Handled by a listener: the confirm can open while the click is still
  // settling, and a click waits for an unhandled dialog.
  let asked = '';
  page.once('dialog', (confirmDialog) => {
    asked = confirmDialog.message();
    void confirmDialog.accept();
  });
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect.poll(() => asked).toContain('1 change will be lost');
  expect(asked).toContain('sign out anyway?');

  await expect(signInLink(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('navigation').first().getByTitle(ROLES.owner.name)).toBeHidden();
  // Reconnect: the pending sign-out ends the server session, the
  // queued edit is gone with it (purged, ADR-0022) — no replay under a
  // future session.
  await ctx.setOffline(false);
  await expect(signInLink(page)).toBeVisible({ timeout: 25_000 });
  // Another member's session shows the server's truth.
  const fresh = await browser.newContext({
    storageState: authFile('member'),
    serviceWorkers: 'block',
  });
  const other = await fresh.newPage();
  await choseWorkspace(fresh);
  await gotoHydrated(other, `/b/${BOARDS.roadmap}`);
  // The board loaded (server truth) — and the queued edit is NOT there:
  // it died with the sign-out, never sent, never replayed.
  await expect(column(other, 'To do')).toBeVisible();
  await expect(card(other, 'E2E offline signout card')).toHaveCount(0, { timeout: 15_000 });
  await fresh.close();
  await ctx.close();
});

// ── J6: never signed in + offline — the offline page, no sign-in invite ─────

test('a device with nothing saved shows the offline page, never a sign-in invitation', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  // Online first: the signed-out face shows, and the neutral shell is
  // precached. No session ever established — nothing is saved.
  await openHome(page);
  await expect(page.getByRole('button', { name: /Sign in with a passkey/ })).toBeVisible();
  await warmServiceWorker(page);
  await ctx.setOffline(true);
  await gotoHydrated(page, BOARDS_PATH).catch(() => {});

  // The offline status page with its Retry — the signed-out invitation
  // would promise a ceremony the network cannot complete.
  await expect(page.getByText("You're offline", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Sign in with a passkey/ })).toBeHidden();
  await expectNoTransportLeakage(page);
  await ctx.close();
});
