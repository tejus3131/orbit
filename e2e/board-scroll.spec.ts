// The board stays where you put it. The card panel narrows the board, so
// opening a card used to hide its own list, and going from one card to the
// next dropped the panel for a moment and clamped the scroll. Layout only
// exists in a real browser, so this is a journey.
import { expect, test, type Locator } from './support/test';

import { gotoHydrated } from './support/board';
import { authFile, BOARDS } from './support/seed';

test.use({ storageState: authFile('member'), viewport: { width: 1280, height: 800 } });

/** Is the whole list inside the visible part of the board? */
const shows = (board: Locator, list: Locator) => async () => {
  const [area, box] = [await board.boundingBox(), await list.boundingBox()];
  if (!area || !box) return false;
  return box.x >= area.x - 1 && box.x + box.width <= area.x + area.width + 1;
};

test('opening cards never loses the list they are in', async ({ page }) => {
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  const board = page.locator('[data-board-scroll]');
  const last = page
    .locator('section[data-column]')
    .filter({ has: page.locator('article[data-card]') })
    .last();
  const cards = last.locator('article[data-card]');
  const panel = page.getByRole('complementary', { name: 'Card' });

  // Opened from the right edge, the list comes out from under the panel.
  await cards.nth(0).click();
  await expect(panel).toBeVisible();
  await expect.poll(shows(board, last)).toBe(true);

  // With the list at the left edge the board sits further along than it could
  // without the panel; the next card leaves it exactly there.
  const left = await last.evaluate((list) => {
    const area = list.closest('[data-board-scroll]')!;
    area.scrollLeft += list.getBoundingClientRect().left - area.getBoundingClientRect().left - 12;
    return area.scrollLeft;
  });
  const title = await cards.nth(1).locator('p').first().innerText();
  await cards.nth(1).click();
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue(title);
  expect(await board.evaluate((el) => el.scrollLeft)).toBe(left);
});
