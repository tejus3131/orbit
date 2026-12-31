// A board's lists are arranged by dragging their headers: into a new order,
// into one column, and out again. Real drags need a real browser, and the
// result has to be the same for the next person who opens the board.
import { expect, test, type Locator, type Page } from './support/test';

import { addCard, card, column, openWorkspace } from './support/board';
import { waitForQuiet } from './support/quiet';
import { authFile } from './support/seed';

test.use({ storageState: authFile('owner'), viewport: { width: 1280, height: 800 } });

/** The columns, left to right, each with its lists top to bottom. */
const layout = (page: Page) =>
  page.locator('[data-list-column]').evaluateAll((columns) =>
    columns.map((one) =>
      [...one.querySelectorAll('section[data-column]')]
        .map((list) => list.querySelector('[data-list-menu] button')?.getAttribute('aria-label'))
        .map((label) => label?.replace('Options for ', '') ?? '(folded)')
        .join(' / '),
    ),
  );

async function dragList(page: Page, list: Locator, to: Locator, at: { x: number; y: number }) {
  // Quiet first: a refresh that re-renders the board mid-drag drops the drag.
  await waitForQuiet(page);
  const saved = page.waitForResponse((res) => /\/_server\/data\/moveList/.test(res.url()));
  await list.locator('header').dragTo(to, {
    sourcePosition: { x: 150, y: 14 },
    targetPosition: at,
  });
  expect((await saved).ok()).toBe(true);
}

test('lists are reordered, stacked, taken apart, folded, and finish cards', async ({ page }) => {
  const run = Date.now().toString(36);
  const list = (name: string) => column(page, name);

  await openWorkspace(page);
  await page.getByRole('button', { name: '+ New board' }).click();
  await page.getByPlaceholder('Q4 launch, Bug triage…').fill(`E2E lists ${run}`);
  await page.getByRole('button', { name: 'Create board' }).click();
  await page
    .locator('[data-boards]')
    .getByRole('link', { name: `E2E lists ${run}` })
    .click();
  await expect(list('To do')).toBeVisible();

  await test.step('Done goes to the front', async () => {
    await dragList(page, list('Done'), list('To do'), { x: 10, y: 300 });
    await expect.poll(() => layout(page)).toEqual(['Done', 'To do', 'In progress']);
  });

  await test.step('three lists share one column, each at its own height', async () => {
    await dragList(page, list('In progress'), list('To do'), { x: 144, y: 600 });
    await expect.poll(() => layout(page)).toEqual(['Done', 'To do / In progress']);
    await dragList(page, list('Done'), list('To do'), { x: 144, y: 60 });
    await expect.poll(() => layout(page)).toEqual(['Done / To do / In progress']);
    for (const name of ['Done', 'To do', 'In progress'])
      await expect(list(name).locator('header')).toBeInViewport();
    await page.reload();
    await expect.poll(() => layout(page)).toEqual(['Done / To do / In progress']);
  });

  await test.step('with all of them folded, the column is one thin strip', async () => {
    const names = ['Done', 'To do', 'In progress'];
    const folded = (name: string) =>
      page.getByRole('button', { name: new RegExp(`^Expand list ${name}, `) });
    for (const name of names)
      await list(name).getByRole('button', { name: 'Collapse list' }).click();
    for (const name of names) expect((await folded(name).boundingBox())!.width).toBeLessThan(50);
    await folded('To do').click();
    for (const name of names) expect((await list(name).boundingBox())!.width).toBeGreaterThan(200);
    for (const name of ['Done', 'In progress'])
      await list(name).getByRole('button', { name: 'Expand list' }).click();
  });

  await test.step('a list leaves the column from the keyboard, and keeps the focus', async () => {
    const options = page.getByRole('button', { name: 'Options for To do' });
    await waitForQuiet(page);
    await options.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'New card' })).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('menuitem', { name: 'Give it its own column' })).toBeFocused();
    const saved = page.waitForResponse((res) => /\/_server\/data\/moveList/.test(res.url()));
    await page.keyboard.press('Enter');
    await expect.poll(() => layout(page)).toEqual(['Done / In progress', 'To do']);
    await saved;
    await waitForQuiet(page);
    await expect(options).toBeFocused();
  });

  await test.step('a folded list is a strip that still takes cards, and finishes them', async () => {
    const todo = list('To do');
    await addCard(todo, 'Ship it');
    await expect(card(todo, 'Ship it').getByText('Syncing')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Options for Done' }).click();
    await page.getByRole('menuitem', { name: 'Give it its own column' }).click();
    await expect.poll(() => layout(page)).toEqual(['In progress', 'Done', 'To do']);
    await page.getByRole('button', { name: 'Options for Done' }).click();
    await page.getByRole('menuitem', { name: 'Finish cards moved here' }).click();
    await expect(list('Done').getByRole('img', { name: /are finished/ })).toBeVisible();

    await list('Done').getByRole('button', { name: 'Collapse list' }).click();
    const strip = page.getByRole('button', { name: /^Expand list Done/ });
    expect((await strip.boundingBox())!.width).toBeLessThan(50);

    await waitForQuiet(page);
    const saved = page.waitForResponse((res) => /\/_server\/data\/moveCard/.test(res.url()));
    await card(page, 'Ship it').dragTo(strip);
    expect((await saved).ok()).toBe(true);
    await expect(card(page, 'Ship it')).toHaveCount(0);
    await expect(page.getByText(/^Finished/)).toBeVisible();
    await page.reload();
    await expect(strip).toHaveAccessibleName(/0 open/);
  });
});

test('what the mouse carries stays in our hand, and Escape puts it back', async ({ page }) => {
  await openWorkspace(page);
  const run = Date.now().toString(36);
  await page.getByRole('button', { name: '+ New board' }).click();
  await page.getByPlaceholder('Q4 launch, Bug triage…').fill(`E2E lists hand ${run}`);
  await page.getByRole('button', { name: 'Create board' }).click();
  await page
    .locator('[data-boards]')
    .getByRole('link', { name: `E2E lists hand ${run}` })
    .click();
  await addCard(column(page, 'To do'), 'Carried');
  await waitForQuiet(page);

  const carried = page.locator('.orb-carried');
  const cursorAt = (x: number, y: number) =>
    page.evaluate(
      ([px, py]) => getComputedStyle(document.elementFromPoint(px!, py!)!).cursor,
      [x, y],
    );
  const middle = async (what: Locator) => {
    const box = (await what.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const to = await middle(column(page, 'In progress'));
  for (const from of [
    await middle(card(column(page, 'To do'), 'Carried')),
    await column(page, 'To do')
      .locator('header')
      .boundingBox()
      .then((box) => ({ x: box!.x + 150, y: box!.y + 14 })),
  ]) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + 20, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await expect(carried).toBeVisible();
    expect(await cursorAt(to.x, to.y)).toContain('grabbing');
    await page.keyboard.press('Escape');
    await expect(carried).toHaveCount(0);
    expect(await cursorAt(to.x, to.y)).not.toContain('grabbing');
    await page.mouse.up();
  }
  await expect(card(column(page, 'To do'), 'Carried')).toBeVisible();
  // Letting go after Escape opens nothing.
  await expect(page.getByRole('complementary')).toHaveCount(0);
  expect(await layout(page)).toEqual(['To do', 'In progress', 'Done']);

  // On a busy page the whole drag can arrive at once, and still counts.
  await card(column(page, 'To do'), 'Carried').evaluate((source, at) => {
    const from = source.getBoundingClientRect();
    const start = { bubbles: true, cancelable: true, clientX: from.x + 20, clientY: from.y + 20 };
    const end = { ...start, clientX: at.x, clientY: at.y, pointerId: 1, pointerType: 'mouse' };
    source.dispatchEvent(new PointerEvent('pointerdown', { ...end, ...start }));
    source.dispatchEvent(new DragEvent('dragstart', start));
    source.dispatchEvent(new PointerEvent('pointerup', end));
  }, to);
  await expect(card(column(page, 'In progress'), 'Carried')).toBeVisible();

  // An empty list shows the shadow, and letting go beside it lands there.
  const from = await middle(card(column(page, 'In progress'), 'Carried'));
  const done = (await column(page, 'Done').boundingBox())!;
  const shadow = column(page, 'Done').locator('[data-drop-placeholder]');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 20, { steps: 4 });
  await page.mouse.move(done.x + 60, done.y + 200, { steps: 8 });
  await expect(shadow).toBeVisible();
  await page.mouse.move(done.x - 6, done.y + 200, { steps: 6 });
  await expect(shadow).toBeVisible();
  await page.mouse.up();
  await expect(card(column(page, 'Done'), 'Carried')).toBeVisible();
});
