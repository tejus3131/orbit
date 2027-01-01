// Board-page locators shared by the journeys. Columns and cards carry
// the data attributes the board's own drag code already uses
// (data-column, data-card); no test-only ids are needed.
import { expect, type Locator, type Page } from '@playwright/test';

import { WORKSPACE_ALPHA } from './seed';

/** A list column, found by its visible name. */
export function column(page: Page, listName: string): Locator {
  return page
    .locator('section[data-column]')
    .filter({ has: page.locator('header').getByText(listName, { exact: true }) });
}

/** Add a card with the form in the header. `list` is a column(). */
export async function addCard(list: Locator, title: string): Promise<void> {
  const page = list.page();
  const listId = await list.getAttribute('data-column');
  await page.getByRole('button', { name: 'Add card', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New card' });
  await form.getByLabel('List', { exact: true }).selectOption(listId!);
  await form.getByLabel('Title').fill(title);
  await form.getByRole('button', { name: 'Add card' }).click();
  await expect(form).toBeHidden();
}

/** A card on the board (not the drawer), found by its exact title — the
 *  title is its own <p>, so "Seed card 1" must not match "Seed card 10".
 *  The title text is climbed to its article rather than filter({ has }):
 *  a non-page-rooted has-locator re-roots per candidate and a
 *  column-scoped chain never matches. */
export function card(scope: Page | Locator, title: string): Locator {
  return scope.getByText(title, { exact: true }).locator('xpath=ancestor::article[@data-card][1]');
}

/** Long columns render a window around the scroll position (#139, above
 *  the 40-card threshold the seeded Roadmap board crosses): a card that
 *  sits below the fold is NOT in the DOM. Journeys that assert on a card
 *  right after a fresh load must scroll its column to it first — this
 *  walks the window down the column until the card renders. Polling,
 *  not a fixed sleep: the window follows the scroll one frame later. */
export async function scrollToCard(scope: Page, title: string): Promise<void> {
  const target = card(scope, title);
  if (await target.isVisible().catch(() => false)) return;
  await scope.evaluate(async () => {
    const containers = document.querySelectorAll<HTMLElement>('[data-cards-scroll]');
    for (const el of containers) await (el.scrollTop = el.scrollHeight);
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    // The window recomputed over the scrolled range; a final settle lets
    // the rendered slice paint before the caller asserts.
  });
  for (let i = 0; i < 20 && !(await target.isVisible().catch(() => false)); i++) {
    await scope.evaluate(async () => {
      const containers = document.querySelectorAll<HTMLElement>('[data-cards-scroll]');
      for (const el of containers) await (el.scrollTop = el.scrollHeight);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
  }
  if (await target.isVisible().catch(() => false)) return;
  // Not below the fold: a column left scrolled down by an earlier step
  // hides a card near its start, so walk back up a page at a time.
  await scope.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('[data-cards-scroll]'))
      el.scrollTop = 0;
  });
  for (let i = 0; i < 60 && !(await target.isVisible().catch(() => false)); i++) {
    await scope.evaluate(async () => {
      for (const el of document.querySelectorAll<HTMLElement>('[data-cards-scroll]')) {
        el.scrollTop += el.clientHeight;
      }
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
  }
  await target.scrollIntoViewIfNeeded().catch(() => {});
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

/** The seed workspace's overview — its boards — on a full page load,
 *  hydration settled. `/home` is the cross-workspace page and `/` the
 *  landing page (ADR-0036). */
export const BOARDS_PATH = `/w/${WORKSPACE_ALPHA}`;

export async function openHome(page: Page): Promise<void> {
  await gotoHydrated(page, BOARDS_PATH);
}

/** The same, waiting for the boards themselves. */
export async function openWorkspace(page: Page): Promise<void> {
  await openHome(page);
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
}

/** To the workspace's people, tags or settings, by the menu beside its name. */
export async function openInWorkspace(
  page: Page,
  what: 'People' | 'Tags' | 'Settings',
): Promise<void> {
  const pane = page.getByRole('navigation', { name: 'Main' });
  // The settings have no left pane, and a way back.
  const back = page.getByRole('link', { name: /^Back to / });
  if (await back.isVisible()) await back.click();
  await pane.getByRole('button', { name: /workspace menu/ }).click();
  await pane.getByRole('menuitem', { name: what }).click();
}

/** Into a workspace by its name: its card on Home, or the trail of a page in
 *  it; from anywhere else by way of Home. All client navigations, so no reload
 *  can hide a stale list. */
export async function openFromHome(page: Page, workspace: string): Promise<void> {
  const name = new RegExp(`^${workspace}`);
  const way = page
    .getByRole('list', { name: 'Workspaces' })
    .or(page.getByRole('navigation', { name: 'You are here' }))
    .getByRole('link', { name });
  if (!(await way.first().isVisible())) {
    await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  }
  await way.first().click();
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

/** Wait until the board's side panels are downloaded. The board fetches
 *  them in idle time, a moment after it renders: a journey with no service
 *  worker that goes offline sooner cannot open them. */
export async function boardPanelsLoaded(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const loaded = performance.getEntriesByType('resource').map((entry) => entry.name);
    return ['CardDrawer', 'BoardChat', 'BoardSettings', 'SidePanel'].every((panel) =>
      loaded.some((url) => url.includes(panel)),
    );
  });
}

/** The workspace link in the top bar's trail: the way back to its boards. */
export function workspaceCrumb(page: Page): Locator {
  return page.getByRole('navigation', { name: 'You are here' }).getByRole('link').first();
}
