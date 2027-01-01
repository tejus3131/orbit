// What must not move or take room: the editor when a format goes on, the
// side of a phone's screen, and the words in the trail (ADR-0048).
import { gotoHydrated, liveBoard } from './support/board';
import { BOARDS, WORKSPACE_ALPHA, authFile } from './support/seed';
import { expect, test } from './support/test';
import { messageMenu } from './support/message';

test.use({ storageState: authFile('owner') });

test('a format keeps every button of a message edit in its place', async ({ page }) => {
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await liveBoard(page).getByTitle('Board chat').click();
  const text = `short ${Date.now().toString(36)}`;
  const box = page.locator('.orb-panel [contenteditable]').last();
  await box.click();
  await box.pressSequentially(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const row = page.locator('[data-msg-id]').filter({ hasText: text });
  await expect(row).toBeInViewport();
  await row.hover();
  await messageMenu(row, 'Edit');

  const form = page.locator('[data-msg-id] form');
  const places = async () => {
    const all = [
      form,
      form.getByRole('button', { name: 'Bold' }),
      form.getByRole('button', { name: 'More formats' }),
      form.getByRole('button', { name: 'Cancel' }),
      form.getByRole('button', { name: 'Save' }),
    ];
    // From the box's own corner: the chat around it may still be moving.
    return form.evaluate(
      (box, parts) =>
        parts.map((part) => {
          const [at, from] = [part!.getBoundingClientRect(), box.getBoundingClientRect()];
          return [at.x - from.x, at.y - from.y, at.width, at.height].map(Math.round);
        }),
      await Promise.all(all.map((one) => one.elementHandle())),
    );
  };
  // The newest message is at the edge: the whole box comes into view.
  await expect(form.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
  const writing = await places();
  await form.locator('[contenteditable]').press('ControlOrMeta+a');
  await form.getByRole('button', { name: 'Bold' }).click();
  await expect(form.locator('strong')).toHaveText(text);
  await expect(form.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');
  expect(await places()).toEqual(writing);
});

test('the trail names the person and leads back to the list', async ({ page }) => {
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/people`);
  await page.getByRole('main').getByRole('link', { name: 'Mia Member' }).first().click();
  const trail = page.getByRole('navigation', { name: 'You are here' });
  await expect(trail.locator('[aria-current="page"]')).toHaveText('Mia Member');
  await expect(page).toHaveTitle(/^Mia Member - /);
  await trail.getByRole('link', { name: 'People' }).click();
  await expect(trail.locator('[aria-current="page"]')).toHaveText('People');
});

test('a phone gives the page its whole width, and a button opens the left pane', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}`);
  expect(await page.getByRole('main').boundingBox()).toMatchObject({ x: 0, width: 390 });
  await page.getByRole('button', { name: 'Open the left pane' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  // It opens under the top bar: the same place closes it.
  await page.getByRole('button', { name: 'Collapse the left pane' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
  await page.getByRole('button', { name: 'Open the left pane' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
});
