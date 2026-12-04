// J12: the session lifecycle, end to end (card #114). A sign-out in one
// tab must reach its sibling in the SAME browser at once — not on the
// sibling's next click, which on a quiet board could be never (its live
// stream may not refuse for up to an access token's hour) — and nothing
// of the ended session may survive on the device for the next user:
// the data cache is purged, and the next account reads only its own
// scope. The sibling case is the inverse of J1's two-device scope
// journey: there two CONTEXTS stand for two devices; here two PAGES
// share one context, one cookie jar.
//
// The signing-out tab opens on /profile on purpose: every authed tab
// holds live SSE wires (inbox everywhere; the board adds two more), and
// localhost is HTTP/1.1 — Chrome caps the browser at six connections
// per origin, so a board in tab A would starve the sign-out POST of a
// slot (the sibling case would deadlock itself). Production rides
// HTTP/2, which multiplexes; the local Node server does not.
//
// The two-tab journey runs FIRST and its sign-out revokes the owner's
// server-side session — the storageState file's cookies are dead after
// it. The next-user journey therefore starts from admin's untouched
// storageState (the shared device story is the same for any first
// user; only the next user's sign-in needs the real UI).
import { expect, test, type Page } from '@playwright/test';

import { signInWithMagicLink } from './support/auth';
import { gotoHydrated, openHome } from './support/board';
import { authFile, BOARDS, ROLES, USERS } from './support/seed';

/** The data cache's keys, straight from the shared per-origin store.
 *  Keys are scoped per user by prefix (`<userId>:…`, lib/cache.ts), so
 *  which user's entries exist — and which are gone — is visible by
 *  name. Read through whatever tab is at hand: every tab in the context
 *  sees the same store. */
async function cacheKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('orbit-cache');
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('entries')) {
            resolve([]);
            db.close();
            return;
          }
          const keys: string[] = [];
          const tx = db.transaction('entries', 'readonly');
          const walk = tx.objectStore('entries').openCursor();
          walk.onsuccess = () => {
            const cursor = walk.result;
            if (cursor) {
              keys.push(String(cursor.key));
              cursor.continue();
            }
          };
          tx.oncomplete = () => {
            resolve(keys);
            db.close();
          };
          tx.onabort = tx.onerror = () => resolve(keys);
        };
        open.onerror = () => resolve([]);
      }),
  );
}

test.describe('the sibling tabs (signed in as the owner)', () => {
  test.use({ storageState: authFile('owner') });

  test('a sign-out in one tab reaches its sibling at once, leaving nothing on the device', async ({
    page,
    context,
  }) => {
    // Tab B — the live board: the full signed-in surface, stream included.
    const tabB = await context.newPage();
    await gotoHydrated(tabB, `/b/${BOARDS.roadmap}`);
    await expect(tabB.locator('section[data-column]').first()).toBeVisible();

    // Tab A — /profile: signed in, one live wire only (the inbox), so the
    // sign-out POST keeps a connection slot beside the tabs' four.
    await gotoHydrated(page, '/profile');
    await expect(page.getByRole('button', { name: ROLES.owner.name })).toBeVisible();

    // The device's cache holds this user's entries before the sign-out
    // (the board's live view seeded its user-scoped key).
    const olivia = `${USERS.olivia}:`;
    await expect
      .poll(async () => (await cacheKeys(tabB)).some((key) => key.startsWith(olivia)), {
        timeout: 10_000,
        message: 'the owner-scoped cache entries exist before the sign-out',
      })
      .toBe(true);

    // Sign out in tab A.
    await page.getByRole('button', { name: ROLES.owner.name }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();

    // The signing-out tab lands signed-out (its own path, #238).
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Sign in' })).toBeVisible();

    // The sibling flips within the same second — no click, no reload: the
    // broadcast (sent as the sign-out landed, never before) told it.
    await expect(tabB.getByRole('button', { name: ROLES.owner.name })).toBeHidden({
      timeout: 1_000,
    });
    await expect(tabB.getByRole('navigation').getByRole('link', { name: 'Sign in' })).toBeVisible({
      timeout: 1_000,
    });
    // …and lands where the signing-out tab lands: the signed-out home, its
    // stale signed-in surfaces gone with the entity store's clear.
    await expect(tabB).toHaveURL('/');
    await expect(tabB.getByRole('heading', { name: 'Your workspaces' })).toBeHidden();

    // Nothing of the session survives on the device: the sign-out purge
    // (tab A's submit, tab B's broadcast handler) emptied the user's
    // scope, and the race brake kept the background writers (the offline
    // predownload was mid-run) from re-landing anything.
    await expect
      .poll(async () => (await cacheKeys(tabB)).filter((key) => key.startsWith(olivia)), {
        timeout: 10_000,
        message: 'no owner-scoped cache entry survives the sign-out',
      })
      .toEqual([]);
  });
});

test.describe('the shared device (signed in as admin)', () => {
  test.use({ storageState: authFile('admin') });

  test('the next user on this device reads only their own cache scope', async ({ page }) => {
    await openHome(page);
    await expect(page.getByRole('button', { name: ROLES.admin.name })).toBeVisible();

    const adam = `${USERS.adam}:`;
    const mia = `${USERS.mia}:`;
    await expect
      .poll(async () => (await cacheKeys(page)).some((key) => key.startsWith(adam)), {
        timeout: 10_000,
        message: 'the admin-scoped cache entries exist before the sign-out',
      })
      .toBe(true);

    // Sign out, then sign the next user in on the same device.
    await page.getByRole('button', { name: ROLES.admin.name }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Sign in' })).toBeVisible();
    await signInWithMagicLink(page, ROLES.member.email);
    await expect(page.getByRole('button', { name: ROLES.member.name })).toBeVisible();

    // The new user's own scope fills — and the previous user's entries
    // are neither served nor re-created: the store holds no key the new
    // user's scope could ever read.
    await expect
      .poll(async () => (await cacheKeys(page)).some((key) => key.startsWith(mia)), {
        timeout: 10_000,
        message: 'the member-scoped cache entries exist after her sign-in',
      })
      .toBe(true);
    expect((await cacheKeys(page)).filter((key) => key.startsWith(adam))).toEqual([]);
  });
});
