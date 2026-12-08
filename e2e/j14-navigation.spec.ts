// J14 — moving around the frame (ADR-0036): the address holds the page and
// the right panel, back and refresh return to them, old addresses forward,
// and the palette and its keys go where they say.
import { expect, test } from './support/test';

import { card, gotoHydrated, openWorkspace } from './support/board';
import { BOARDS, WORKSPACE_ALPHA, authFile } from './support/seed';

test.use({ storageState: authFile('member') });

test('refresh keeps the card open; back closes it, then returns to the boards', async ({
  page,
}) => {
  const drawer = page.getByRole('complementary');
  await openWorkspace(page);
  await page.locator(`[data-boards] a[href="/b/${BOARDS.roadmap}"]`).click();
  await card(page, 'Seed card 1').click();
  await expect(page).toHaveURL(/\?card=/);
  await expect(drawer).toBeVisible();

  await page.reload();
  await expect(drawer).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(`/b/${BOARDS.roadmap}`);
  await expect(drawer).toBeHidden();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}`);
});

test('the panel stays when you switch boards', async ({ page }) => {
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await card(page, 'Seed card 1').click();
  await expect(page).toHaveURL(/\?card=/);
  await page
    .getByRole('navigation', { name: 'Main' })
    .locator(`a[href^="/b/${BOARDS.announcements}"]`)
    .click();
  await expect(page).toHaveURL(new RegExp(`/b/${BOARDS.announcements}\\?card=.*on=`));
  await expect(page.getByRole('complementary').getByText('Seed card 1').first()).toBeVisible();
});

test('with nothing behind, back goes one level up and stays in the app', async ({ page }) => {
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}`);
});

test('old addresses forward and sign-in sends a signed-in visitor on', async ({ page }) => {
  await page.goto('/profile');
  await expect(page).toHaveURL('/home/profile');
  await page.goto(`/w/${WORKSPACE_ALPHA}/members`);
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}/people`);
  await page.goto('/sign-in');
  await expect(page).toHaveURL('/home');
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
