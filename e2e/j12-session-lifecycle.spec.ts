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
// Every journey here ends a session, so every journey first signs in
// a session of its own: the seeded storageState files are shared with
// the rest of the suite (j11 sweeps as the owner; r126 binds as
// admin), and a sign-out revokes the session a file holds for every
// later spec that reads it. A fresh context signs in by the real
// ceremony and ends only what it created — and the shared-device story
// gains the sign-in a real shared device starts with.
import { expect, test, type Page } from './support/test';

import { signInWithMagicLink } from './support/auth';
import { gotoHydrated, openHome } from './support/board';
import { BOARDS, ROLES, USERS } from './support/seed';
import { sayYes } from './support/confirm';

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
  test('a sign-out in one tab reaches its sibling at once, leaving nothing on the device', async ({
    browser,
  }) => {
    // The session this journey ends is its own: the seeded storageState
    // files are shared with the rest of the suite (j11 sweeps as the
    // owner; r126 binds as admin), and a sign-out revokes the session a
    // file holds for every later spec that reads it. A fresh context
    // signs the owner in by the real ceremony and ends only that.
    const context = await browser.newContext();
    // Tab A — /profile: signed in, one live wire only (the inbox), so
    // the sign-out POST keeps a connection slot beside the tabs' four.
    const tabA = await context.newPage();
    await signInWithMagicLink(tabA, ROLES.owner.email);
    await gotoHydrated(tabA, '/home/profile');
    await expect(tabA.getByRole('button', { name: ROLES.owner.name })).toBeVisible();

    // Tab B — the live board: the full signed-in surface, stream included.
    const tabB = await context.newPage();
    await gotoHydrated(tabB, `/b/${BOARDS.roadmap}`);
    await expect(tabB.locator('section[data-column]').first()).toBeVisible();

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
    await tabA.getByRole('button', { name: ROLES.owner.name }).click();
    await tabA.getByRole('menuitem', { name: 'Sign out' }).click();
    await sayYes(tabA, 'Sign out');

    // The signing-out tab lands signed-out (its own path, #238).
    await expect(tabA.getByRole('navigation').getByRole('link', { name: 'Sign in' })).toBeVisible();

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
    await expect(tabB.getByRole('heading', { name: 'Home', exact: true })).toBeHidden();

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
    await context.close();
  });
});

test.describe('the shared device (signed in as admin)', () => {
  test('the next user on this device reads only their own cache scope', async ({ browser }) => {
    // Own session (see the sibling journey): the seeded admin file is
    // r126's too — this journey ends only the session it created.
    const context = await browser.newContext();
    const page = await context.newPage();
    await signInWithMagicLink(page, ROLES.admin.email);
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
    await sayYes(page, 'Sign out');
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
    await context.close();
  });
});
