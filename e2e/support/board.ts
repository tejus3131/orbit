// Board-page locators shared by the journeys. Columns and cards carry
// the data attributes the board's own drag code already uses
// (data-column, data-card); no test-only ids are needed.
import { expect, type Locator, type Page } from '@playwright/test';

/** A list column, found by its visible name. */
export function column(page: Page, listName: string): Locator {
  return page
    .locator('section[data-column]')
    .filter({ has: page.locator('header').getByText(listName, { exact: true }) });
}

/** A card on the board (not the drawer), found by its exact title — the
 *  title is its own <p>, so "Seed card 1" must not match "Seed card 10".
 *  The title text is climbed to its article rather than filter({ has }):
 *  a non-page-rooted has-locator re-roots per candidate and a
 *  column-scoped chain never matches. */
export function card(scope: Page | Locator, title: string): Locator {
  return scope.getByText(title, { exact: true }).locator('xpath=ancestor::article[@data-card][1]');
}

/** The live board main. Historically (#154) a full load mounted a
 *  second, dead <main> beside the live one; the hydration fix (#234's
 *  family — j0 asserts one <main>) removed it. Kept as the scoping
 *  helper for header controls, so journeys address the board's own
 *  main whatever else the document holds. */
export function liveBoard(page: Page): Locator {
  return page.locator('main').filter({ has: page.locator('article[data-card]') });
}

/**
 * Navigate and wait for hydration: SSR renders real buttons before their
 * handlers attach, and a click in that window is silently lost. Solid's
 * client runtime flags `_$HY.done` once the hydrate pass has run.
 */
export async function gotoHydrated(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(
    () => (globalThis as { _$HY?: { done?: boolean } })._$HY?.done === true,
  );
}

/**
 * Reach home on a full page load, hydration settled. The pre-#234 detour
 * (in via /legal/terms, because a full load of `/` hydrated detached and
 * its buttons were dead) is gone — j3's interactivity test and j0's
 * journeys hold the fix.
 */
export async function openHome(page: Page): Promise<void> {
  await gotoHydrated(page, '/');
}

/** Home: open a workspace from the picker when none is current yet. */
export async function openWorkspace(page: Page, name: string): Promise<void> {
  await openHome(page);
  const pick = page.getByRole('button', { name: new RegExp(`^${name} .*Open`) });
  const boardsSearch = page.getByPlaceholder('Search boards…');
  await expect(pick.or(boardsSearch).first()).toBeVisible();
  if (await pick.isVisible()) await pick.click();
  await expect(boardsSearch).toBeVisible();
}

/** Wait until the dashboard's board list is saved on the device. It is
 * written when the live list first answers, a moment after hydration —
 * a journey that goes offline sooner tests a device with no list.
 * `expect.poll`, because `waitForFunction` takes an async predicate's
 * promise itself as truthy. */
export async function boardListSaved(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const request = indexedDB.open('orbit-cache');
            request.onerror = () => resolve(false);
            request.onsuccess = () => {
              const db = request.result;
              if (!db.objectStoreNames.contains('entries')) return resolve(false);
              const keys = db.transaction('entries').objectStore('entries').getAllKeys();
              keys.onsuccess = () => {
                db.close();
                resolve(keys.result.some((key) => String(key).endsWith(':boards')));
              };
            };
          }),
      ),
    )
    .toBe(true);
}
