// Card #261's journeys: the profile, a teammate's page, New workspace
// and a connection page are truthful offline. The predownload (#259)
// now saves the profile page's own reads (connections list, status)
// through the same offline wrappers the page reads, so /profile opens
// from saved data on a device that NEVER visited it — no red panel, no
// unhandled "Failed to fetch". A teammate's page shows what is saved or
// says it needs a connection — never "you don't share a workspace",
// which is only ever the server's answer. Everything refreshes by
// itself when the connection returns.
import { expect, test, type Browser, type BrowserContext, type Page } from './support/test';

import { gotoHydrated, openHome, BOARDS_PATH } from './support/board';
import { authFile, ROLES, USERS } from './support/seed';

/** The shared "disabled, and why" note (src/components/OfflineNote). */
const NOTE = 'Offline — needs a connection';
/** Nothing a network failure could legitimately print. */
const LEAKAGE = /TypeError|Failed to fetch|Load failed|Uncaught Client Exception/i;
/** Mia's seeded connections (supabase/seed.sql). */
const TOKENS = {
  legacy: '5eed0000-0000-4000-8007-000000000001',
  accountOnly: '5eed0000-0000-4000-8007-000000000003',
};

/** The device's workspace choice: the ob_ws cookie makes Alpha current. */
async function choseWorkspace(context: BrowserContext): Promise<void> {
  await context.addCookies([
    {
      name: 'ob_ws',
      value: '5eed0000-0000-4000-8001-00000000000a',
      url: 'http://localhost:3000',
      sameSite: 'Lax',
    },
  ]);
}

/** A fresh signed-in context that allows the service worker — the
 *  offline full loads need its shell fallback and precached chunks. */
async function context(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    storageState: authFile('member'),
    serviceWorkers: 'allow',
  });
  await choseWorkspace(ctx);
  return ctx;
}

/** Warm the service worker: install + activation, then reload so the
 *  page comes under its control (offline-predownload.spec.ts's dance). */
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

/** The saved copies' keys (offline-identity's `orbit-offline` store —
 *  where the offline wrapper keeps them), as strings. */
async function savedKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const request = indexedDB.open('orbit-offline');
        request.onerror = () => resolve([]);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('saved')) return resolve([]);
          const keys = db.transaction('saved').objectStore('saved').getAllKeys();
          keys.onsuccess = () => {
            db.close();
            resolve(keys.result.map(String));
          };
        };
      }),
  );
}

/** Drop the per-user throttle marker: the load that follows must run
 *  the predownload from scratch (offline-predownload.spec.ts's dance). */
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

async function expectNoLeakage(page: Page): Promise<void> {
  const body = await page.evaluate(() => document.body.innerText);
  expect(body, 'no raw transport or crash text').not.toMatch(LEAKAGE);
}

/** The member's face in the nav: the avatar button's title. */
const avatarOf = (page: Page) => page.getByRole('navigation').first().getByTitle(ROLES.member.name);

// ── J1: the whole journey — profile from predownload, honest teammate
// face, New workspace reason, reconnect refreshes ────────────────────

test('offline profile, teammate page and New workspace are truthful; reconnect refreshes', async ({
  browser,
}) => {
  const ctx = await context(browser);
  const page = await ctx.newPage();

  // Online, signed in — and /profile is NEVER visited: only the
  // predownload can put its reads on this device.
  await openHome(page);
  await expect(avatarOf(page)).toBeVisible();
  await warmServiceWorker(page);
  await clearThrottleMarker(page);
  await gotoHydrated(page, BOARDS_PATH);

  // The predownload's profile-page keys: the connections list and the
  // status, saved through the same wrappers /profile reads.
  await expect
    .poll(
      async () => {
        const keys = await savedKeys(page);
        return (
          keys.some((key) => key.endsWith(':my-tokens')) &&
          keys.some((key) => key.endsWith(':my-status'))
        );
      },
      { timeout: 30_000 },
    )
    .toBe(true);

  // Offline: a FULL load of /profile — the shell, the saved identity,
  // and the predownloaded tokens + status. Saved data paints: not the
  // red panel, not the offline status page.
  await ctx.setOffline(true);
  await gotoHydrated(page, '/home/profile').catch(() => {});

  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText(ROLES.member.email)).toBeVisible();
  await expect(page.getByText("Couldn't load your profile")).toBeHidden();
  await expect(page.getByText("You're offline", { exact: true })).toBeHidden();
  // Account changes wait for the connection, with the reason beside them.
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await expect(page.getByText(NOTE).first()).toBeVisible();
  // The work hours section paints from the predownloaded status, its
  // inputs disabled — the saved window still shows.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Notifications' })
    .click();
  await expect(page.getByLabel('Work hours start')).toBeDisabled();
  await expectNoLeakage(page);

  // Offline: a teammate's page this device NEVER opened — the honest
  // "needs a connection", never a claim about sharing a workspace.
  await gotoHydrated(page, `/u/${USERS.olivia}`).catch(() => {});

  await expect(page.getByText('Offline — this profile needs a connection to open.')).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("you don't share a workspace")).toBeHidden();
  await expectNoLeakage(page);

  // Offline: New workspace says why it is unavailable before the user
  // starts typing — the entry point is a menuitem in the switcher menu.
  await page.getByTitle('Switch workspace').click();
  await expect(page.getByRole('menuitem', { name: '+ New workspace' })).toBeDisabled();
  await expect(page.getByText('Creating a workspace needs a connection')).toBeVisible();

  // Reconnect: controls re-enable in place (the switcher menu is still
  // open, its entry point un-greys with no reload), and the teammate's
  // page fills in on its own — no retry, no navigation.
  await ctx.setOffline(false);
  await expect(page.getByRole('menuitem', { name: '+ New workspace' })).toBeEnabled({
    timeout: 20_000,
  });
  await expect(page.getByText('Creating a workspace needs a connection')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Olivia Owner' })).toBeVisible({
    timeout: 20_000,
  });
  await ctx.close();
});

// ── J2: a teammate page that WAS visited online paints from the saved
// copy — the "what is saved on this device" arm ────────────────────────

test('offline reload of a visited teammate page paints the saved profile', async ({ browser }) => {
  const ctx = await context(browser);
  const page = await ctx.newPage();

  // Online: visit Olivia's page once — the offline wrapper saves it.
  await openHome(page);
  await warmServiceWorker(page);
  await gotoHydrated(page, `/u/${USERS.olivia}`);
  await expect(page.getByRole('heading', { name: 'Olivia Owner' })).toBeVisible();

  // Offline: a FULL reload paints the saved copy — never the loading
  // lie about sharing a workspace, never a transport error.
  await ctx.setOffline(true);
  await gotoHydrated(page, `/u/${USERS.olivia}`).catch(() => {});

  await expect(page.getByRole('heading', { name: 'Olivia Owner' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText('Offline — this profile needs a connection to open.')).toBeHidden();
  await expect(page.getByText("you don't share a workspace")).toBeHidden();
  await expectNoLeakage(page);
  await ctx.close();
});

// ── J3: the connection page — saved detail renders offline with the
// controls disabled; a never-seen connection says why; both fill in ──

test('offline connection page serves the saved copy or says why; reconnect fills it in', async ({
  browser,
}) => {
  const ctx = await context(browser);
  const page = await ctx.newPage();

  // Online: open one connection — the detail and the workspace choices
  // save through their offline wrappers.
  await gotoHydrated(page, '/home/agents');
  await page.locator(`a[href="/home/agents/${TOKENS.legacy}"]`).click();
  await expect(page.getByRole('heading', { name: 'seed: legacy unscoped' })).toBeVisible();
  await warmServiceWorker(page);

  // Offline: the SAME connection opens from the saved copy — the page
  // renders with its changes disabled and the reason shown.
  await ctx.setOffline(true);
  await gotoHydrated(page, `/home/agents/${TOKENS.legacy}`).catch(() => {});

  await expect(page.getByRole('heading', { name: 'seed: legacy unscoped' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByLabel('Connection name')).toBeDisabled();
  await expect(page.getByText(NOTE).first()).toBeVisible();
  await expect(
    page.getByText("This connection's details aren't saved on this device"),
  ).toBeHidden();
  await expectNoLeakage(page);

  // Offline: a connection this device NEVER saw keeps the honest gate.
  await gotoHydrated(page, `/home/agents/${TOKENS.accountOnly}`).catch(() => {});

  await expect(page.getByText("You're offline — can't open this connection")).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByText("This connection's details aren't saved on this device"),
  ).toBeVisible();

  // Reconnect: the gate lifts and the page fills in on its own.
  await ctx.setOffline(false);
  await expect(page.getByRole('heading', { name: 'seed: account only' })).toBeVisible({
    timeout: 20_000,
  });
  await ctx.close();
});
