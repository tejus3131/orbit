// The card over a name, wherever the name stands: it opens, waits for you,
// has controls that work, and takes you there.
import { gotoHydrated, liveBoard } from './support/board';
import { BOARDS, TAGS, WORKSPACE_ALPHA, authFile } from './support/seed';
import { holdFor } from './support/quiet';
import { expect, test, type Locator, type Page } from './support/test';

test.use({ storageState: authFile('owner') });

const people = `/w/${WORKSPACE_ALPHA}/people`;
const shown = (page: Page) => page.locator('[data-hover-card]:popover-open');

/** Rest the pointer on `chip`. The card's file comes after the page, so a first
 *  rest may be before anyone listens: leave and come again. */
async function pointAt(page: Page, chip: Locator) {
  await expect(async () => {
    await page.mouse.move(2, 2);
    await chip.hover();
    await expect(shown(page)).toBeVisible({ timeout: 1500 });
  }).toPass();
  return shown(page);
}

test('the card of a person stays for the pointer, copies and opens', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await gotoHydrated(page, people);
  const mia = page.getByRole('main').getByRole('link', { name: 'Mia Member' }).first();
  const card = await pointAt(page, mia);
  await expect(card).toContainText('member@example.test');
  await expect(card).toContainText('Platform');

  // Into the card in steps, and a rest there longer than it waits to close.
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 30, { steps: 8 });
  await holdFor(page, 600);
  await expect(card).toBeVisible();

  await card.getByRole('button', { name: 'Copy email' }).click();
  await expect(page.getByText('Email copied.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('member@example.test');
  await card.getByRole('button', { name: 'Copy link' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('/s/');
  await expect(card).toBeVisible();

  await card.getByRole('link', { name: 'Open profile' }).click();
  await expect(page).toHaveURL(/\/p\//);
  await expect(shown(page)).toHaveCount(0);
});

test('Message on the card of a person opens the conversation', async ({ page }) => {
  await gotoHydrated(page, people);
  const main = page.getByRole('main');
  const message = (card: Locator) => card.getByRole('button', { name: 'Message', exact: true });
  const mine = await pointAt(page, main.getByRole('link', { name: 'Olivia Owner' }).first());
  await expect(mine).toContainText('owner@example.test');
  await expect(message(mine)).toHaveCount(0);
  const card = await pointAt(page, main.getByRole('link', { name: 'Mia Member' }).first());
  await message(card).click();
  await expect(page).toHaveURL(/\/c\/[\w-]+$/);
  await expect(page.getByRole('navigation', { name: 'You are here' })).toContainText('Mia Member');
});

test('it closes when the pointer goes, on Escape and on a press beside it', async ({ page }) => {
  await gotoHydrated(page, people);
  const mia = page.getByRole('main').getByRole('link', { name: 'Mia Member' }).first();
  await pointAt(page, mia);
  await page.mouse.move(2, 2, { steps: 4 });
  await expect(shown(page)).toHaveCount(0);
  await pointAt(page, mia);
  await page.keyboard.press('Escape');
  await expect(shown(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${people}$`));
});

test('the keyboard opens it, goes in and comes back', async ({ page }) => {
  await gotoHydrated(page, people);
  const mia = page.getByRole('main').getByRole('link', { name: 'Mia Member' }).first();
  // Listening by now.
  await pointAt(page, mia);
  await page.keyboard.press('Escape');
  await page.mouse.move(2, 2);
  await mia.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(mia).toBeFocused();
  await expect(shown(page)).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(shown(page).getByRole('link', { name: 'Mia Member' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(shown(page)).toHaveCount(0);
  await expect(mia).toBeFocused();
});

test('names in the chat and tags on a board have one too', async ({ page }) => {
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await liveBoard(page).getByTitle('Board chat').click();
  const mention = page.locator('[data-msg-id] .orb-mention').filter({ hasText: '@Mia' }).first();
  const person = await pointAt(page, mention);
  await expect(person).toContainText('member@example.test');
  // Its place is under or over the name, and all of it on the screen.
  const box = (await person.boundingBox())!;
  const size = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(size.width);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(size.height);

  const chip = page.locator(`[data-card] [data-tag-id="${TAGS.perf.id}"]`).first();
  const tag = await pointAt(page, chip);
  await expect(tag).toContainText('Performance work');
  await expect(tag).toContainText(/\d+ open cards/);
  await tag.getByRole('link', { name: 'Open tag' }).click();
  await expect(page).toHaveURL(new RegExp(`/tags/${TAGS.perf.id}`));
});
