// 118: the error-boundary isolation journey. The dev-only ?fault=<panel>
// seam (card #118) throws inside ONE panel; the panel collapses to its
// inline face while every other panel on the page stays interactive.
// The seam is statically dead in production builds (dev-fault.test.tsx
// pins the env gate; the built bundles contain no fault code), so this
// journey runs against the dev server — the production gate for it is
// the unit suite.
//
// Expected dev-console noise, not a failure: panels that mount during
// hydration (board, notifications, search, profile, members) throw
// mid-hydrate, where the server — which cannot inject the fault —
// rendered the children. Solid logs "Hydration key miss" for the
// fallback's first (detached) template claim and then re-renders it
// attached once hydration exits; the panel face is interactive and
// PanelError mounts exactly once (verified: one ui_error per fault).
// The same path carries REAL hydration-time errors in production, which
// is why the seam fires there rather than deferring past hydration.
import { expect, test, type Page } from '@playwright/test';

import { gotoHydrated } from './support/board';
import { BOARDS, WORKSPACE_ALPHA, authFile } from './support/seed';

test.use({ storageState: authFile('member') });

/** The compact panel face: the sentence, Retry, Details. */
async function expectPanelError(page: Page, label: string) {
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(`Couldn’t load ${label}`);
  await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Details' })).toBeVisible();
}

/** The chat panel's composer — proof the chat panel mounted and lives.
 *  (SmartTextarea paints its hint via data-placeholder, so the
 *  attribute selector is how j4/j10 address it too.) */
async function expectChatAlive(page: Page) {
  await expect(
    page.locator('[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]'),
  ).toBeVisible();
}

// The fault seam only exists in dev builds, so this journey runs against
// the dev server — where the first visit to a route pays Vite's on-demand
// compile (the board route is the app's biggest). The other journeys'
// 60s budget assumes a prebuilt server; this one buys compile headroom.
test.setTimeout(180_000);

test('a fault in each board panel leaves the rest interactive', async ({ page }) => {
  await test.step('fault=chat — the panel body collapses, its own header and the board still work', async () => {
    await gotoHydrated(page, `/b/${BOARDS.roadmap}?fault=chat`);
    await page.getByTitle('Board chat').click();
    await expectPanelError(page, 'chat');
    // The errored panel's own header chrome (outside the boundary)
    // still closes it — the backdrop is gone, the board is back.
    await page.getByTitle('Close', { exact: true }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    // …and a card opens a healthy drawer over the recovered board.
    await page.locator('article[data-card]').first().click();
    const drawer = page.getByRole('complementary');
    await expect(drawer).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await drawer.getByRole('button', { name: '×' }).click();
  });

  await test.step('fault=settings — the settings tab collapses, the panel header still switches to a healthy chat', async () => {
    await gotoHydrated(page, `/b/${BOARDS.roadmap}?fault=settings`);
    await page.getByTitle(/Board settings/).click();
    await expectPanelError(page, 'settings');
    // The panel's own tab buttons live outside the boundary: switching
    // to chat swaps in a healthy body.
    await page.getByRole('button', { name: '💬 Chat' }).click();
    await expectChatAlive(page);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByTitle('Close', { exact: true }).click();
  });

  await test.step('fault=card-drawer — the drawer collapses, the board header still opens the chat', async () => {
    await gotoHydrated(page, `/b/${BOARDS.roadmap}?fault=card-drawer`);
    await page.locator('article[data-card]').first().click();
    await expectPanelError(page, 'this card');
    // The columns stay on screen (the board's own boundary is healthy)…
    await expect(page.locator('article[data-card]').first()).toBeVisible();
    // …and the board header's chat button closes the broken drawer and
    // opens a healthy panel (one panel, one owner).
    await page.getByTitle('Board chat').click();
    await expectChatAlive(page);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByTitle('Close', { exact: true }).click();
  });

  await test.step('fault=board — the columns collapse, the header and chat still work', async () => {
    await gotoHydrated(page, `/b/${BOARDS.roadmap}?fault=board`);
    await expectPanelError(page, 'the board');
    await expect(page.locator('article[data-card]')).toHaveCount(0);
    // The header never left and the chat panel opens fine.
    await page.getByTitle('Board chat').click();
    await expectChatAlive(page);
    await page.getByTitle('Close', { exact: true }).click();
  });

  await test.step('fault=notifications — the toast corner collapses, the board still works', async () => {
    await gotoHydrated(page, `/b/${BOARDS.roadmap}?fault=notifications`);
    await expectPanelError(page, 'notifications');
    // The board underneath stays interactive: a card opens its drawer.
    await page.locator('article[data-card]').first().click();
    await expect(page.getByRole('complementary')).toBeVisible();
  });
});

test('a fault in each full-page panel leaves the shell interactive', async ({ page }) => {
  await test.step('search — results collapse, the filter bar still types', async () => {
    await gotoHydrated(page, '/search?fault=search');
    await expectPanelError(page, 'search results');
    await expect(page.getByRole('heading', { name: 'Search cards' })).toBeVisible();
    const input = page.getByPlaceholder('Search title, description, or #number…');
    await input.fill('seed');
    await expect(input).toHaveValue('seed');
  });

  await test.step('profile — sections collapse, the page header and nav stay', async () => {
    await gotoHydrated(page, '/profile?fault=profile');
    await expectPanelError(page, 'your profile');
    await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mia Member' })).toBeVisible();
  });

  await test.step('members — roster collapses, the nav stays', async () => {
    await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/members?fault=members`);
    await expectPanelError(page, 'members');
    await expect(page.locator('main')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mia Member' })).toBeVisible();
  });
});
