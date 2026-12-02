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

/** A card on the board (not the drawer), found by its title. */
export function card(scope: Page | Locator, title: string): Locator {
  return scope.locator('article[data-card]').filter({ hasText: title });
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
 * Reach home by a client-side navigation. Known bug (reported on #154):
 * on a full page load of `/` the dashboard's buttons never hydrate (no
 * handlers attach; clicks are silently lost) while the same page
 * reached through the router works. Until that is fixed, journeys enter
 * home from a light page via the header logo. j3's `test.fail` repro
 * flags when the workaround can go.
 */
export async function openHome(page: Page): Promise<void> {
  await gotoHydrated(page, '/legal/terms');
  await page.getByRole('navigation').getByRole('link', { name: /Orbit/ }).click();
  await expect(page).toHaveURL('/');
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
