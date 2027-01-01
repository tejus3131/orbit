// J14 — moving around the frame (ADR-0036): the address holds the page and
// the right panel, back and refresh return to them, old addresses forward,
// and the palette and its keys go where they say.
import type { Locator } from '@playwright/test';

import { expect, test } from './support/test';

import { card, gotoHydrated, openInWorkspace, openWorkspace } from './support/board';
import { BOARDS, ROLES, WORKSPACE_ALPHA, authFile } from './support/seed';

test.use({ storageState: authFile('member') });

const board = (id: string) => `/w/${WORKSPACE_ALPHA}/b/${id}`;

test('refresh keeps the card open; back closes it, then returns to the boards', async ({
  page,
}) => {
  const drawer = page.getByRole('complementary');
  await openWorkspace(page);
  await page.locator(`[data-boards] a[href="${board(BOARDS.roadmap)}"]`).click();
  await card(page, 'Seed card 1').click();
  await expect(page).toHaveURL(/\?card=/);
  await expect(drawer).toBeVisible();

  await page.reload();
  await expect(drawer).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(board(BOARDS.roadmap));
  await expect(drawer).toBeHidden();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}`);
});

test('the panel stays when you switch boards', async ({ page }) => {
  await gotoHydrated(page, board(BOARDS.roadmap));
  await card(page, 'Seed card 1').click();
  await expect(page).toHaveURL(/\?card=/);
  await page
    .getByRole('navigation', { name: 'Main' })
    .locator(`a[href^="${board(BOARDS.announcements)}"]`)
    .click();
  await expect(page).toHaveURL(new RegExp(`${board(BOARDS.announcements)}\\?card=.*on=`));
  await expect(page.getByRole('complementary').getByRole('textbox', { name: 'Title' })).toHaveValue(
    'Seed card 1',
  );
});

test('with nothing behind, back goes one level up and stays in the app', async ({ page }) => {
  await gotoHydrated(page, board(BOARDS.roadmap));
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}`);
});

test('old addresses forward and sign-in sends a signed-in visitor on', async ({ page }) => {
  await page.goto('/profile');
  await expect(page).toHaveURL('/home/profile');
  await page.goto(`/w/${WORKSPACE_ALPHA}/members`);
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}/people`);
  // The signed-in visitor is sent on to where Orbit opens.
  await page.goto('/sign-in');
  await expect(page).toHaveURL('/home');
  await page.goto('/legal/terms');
  await expect(page).toHaveURL('/terms');
});

test('a short address finds its workspace and keeps what was open', async ({ page }) => {
  await page.goto(`/b/${BOARDS.roadmap}?chat=1`);
  await expect(page).toHaveURL(`${board(BOARDS.roadmap)}?chat=1`);
  await expect(page.getByRole('complementary')).toBeVisible();
});

test('a shared link opens the same place', async ({ page }) => {
  await gotoHydrated(page, board(BOARDS.roadmap));
  await card(page, 'Seed card 1').click();
  await expect(page).toHaveURL(/\?card=/);
  const opened = new URL(page.url());
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy a link to this page' }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).pathname).toMatch(/^\/s\/[\w-]+$/);
  expect(link.length).toBeLessThan(opened.href.length);
  await page.goto(link);
  await expect(page).toHaveURL(`${opened.pathname}${opened.search}`);
  await expect(page.getByRole('complementary')).toBeVisible();
});

test('Orbit opens on Home, and only a workspace has a left pane', async ({ page }) => {
  const pane = page.getByRole('navigation', { name: 'Main' });
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/people`);
  await expect(pane).toBeVisible();
  await page.goto('/open');
  await expect(page).toHaveURL('/home');
  const workspaces = page.getByRole('list', { name: 'Workspaces' });
  await expect(workspaces.getByRole('button', { name: 'New workspace' })).toBeVisible();
  await expect(pane).toHaveCount(0);

  // Your account is under your picture, and has no pane either.
  await page.getByRole('button', { name: ROLES.member.name }).click();
  await page.getByRole('menuitem', { name: 'Appearance' }).click();
  await expect(page).toHaveURL('/home/appearance');
  await expect(pane).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'Account' })
    .getByRole('link', { name: 'Security' })
    .click();
  await expect(page.getByRole('heading', { name: 'Security', exact: true })).toBeVisible();

  // The mark leads Home from everywhere; a card opens its workspace.
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await workspaces.getByRole('link', { name: /^Seed Alpha/ }).click();
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}`);
  await expect(pane).toBeVisible();

  // So do its settings, as its people and tags.
  await openInWorkspace(page, 'Settings');
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}/settings`);
  await expect(pane).toBeVisible();
});

test('going from page to page moves neither the top bar nor the page', async ({ page }) => {
  const places = async () => {
    const x = async (what: Locator) => Math.round((await what.boundingBox())!.x);
    return {
      mark: await x(page.getByRole('link', { name: 'Home', exact: true }).first()),
      back: await x(page.getByRole('button', { name: 'Back', exact: true })),
      you: await x(page.locator('[data-you-menu]')),
    };
  };
  const title = async () =>
    Math.round((await page.getByRole('heading', { level: 1 }).boundingBox())!.x);
  const inWorkspace = ['', '/people', '/tags', '/settings', '/channels'].map(
    (part) => `/w/${WORKSPACE_ALPHA}${part}`,
  );
  const outside = ['/home', '/home/profile', '/home/data', '/search'];
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 900 });
    let bar: Awaited<ReturnType<typeof places>> | undefined;
    for (const group of [inWorkspace, outside]) {
      let left: number | undefined;
      for (const path of group) {
        await gotoHydrated(page, path);
        await expect(page.locator('[data-you-menu]')).toBeVisible();
        bar ??= await places();
        expect(await places(), `${path} at ${width}`).toEqual(bar);
        left ??= await title();
        expect(await title(), `${path} at ${width}`).toBe(left);
      }
    }
  }
});

test('the account leads back to Home', async ({ page }) => {
  await gotoHydrated(page, '/home/data');
  await page.getByRole('link', { name: 'Back to Home' }).click();
  await expect(page).toHaveURL('/home');
  // Short or long, the page ends with its links at the bottom.
  const foot = page.getByRole('navigation', { name: /^About / });
  await foot.scrollIntoViewIfNeeded();
  const box = (await foot.boundingBox())!;
  const height = page.viewportSize()!.height;
  expect(height - (box.y + box.height)).toBeLessThan(40);
});

test('the palette and the go keys', async ({ page }) => {
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}`);
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Search or jump' });
  await palette.getByPlaceholder('Search or jump…').fill('people');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}/people`);
  await expect(palette).toBeHidden();

  await page.keyboard.press('g');
  await page.keyboard.press('h');
  await expect(page).toHaveURL('/home');
});

test('the palette reaches cards, people and tags at their addresses, online and offline', async ({
  page,
  context,
}) => {
  await openWorkspace(page);
  const palette = page.getByRole('dialog', { name: 'Search or jump' });
  const input = palette.getByPlaceholder('Search or jump…');
  const open = async (query: string) => {
    await page.keyboard.press('ControlOrMeta+k');
    await input.fill(query);
  };

  await open('#1');
  await palette.getByRole('option', { name: /Seed card 1 .*Roadmap/ }).click();
  await expect(page).toHaveURL(new RegExp(`${board(BOARDS.roadmap)}\\?card=`));
  await expect(page.getByRole('complementary')).toBeVisible();

  await open('#perf');
  await expect(palette.getByRole('option', { name: 'perf' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/w/${WORKSPACE_ALPHA}/tags/`));

  // Offline: the saved boards still answer, and the palette says so.
  await context.setOffline(true);
  await open('Roadmap');
  await expect(palette.getByRole('status')).toContainText('Offline');
  await expect(palette.getByRole('option', { name: 'Roadmap', exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette).toBeHidden();
  await context.setOffline(false);
});

test('search takes focus when opened from the palette, and asks for a workspace without one', async ({
  page,
  context,
}) => {
  await openWorkspace(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Search or jump…').fill('Seed');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page).toHaveURL(/\/search\?q=Seed/);
  await expect(page.getByRole('searchbox', { name: 'Search cards' })).toBeFocused();

  await context.clearCookies({ name: 'ob_ws' });
  await page.goto('/search?q=Seed');
  await expect(page.getByText('Pick a workspace to search')).toBeVisible();
});
