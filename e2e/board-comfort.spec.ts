// What makes a board comfortable for one person: the left pane stays closed,
// a card is made with everything on it, and priorities can have a colour.
import { expect, test } from './support/test';

import { card, column, openWorkspace } from './support/board';
import { authFile } from './support/seed';

test.use({ storageState: authFile('owner'), viewport: { width: 1280, height: 800 } });

test('the pane stays closed, a full card is made in one go, priorities take a colour', async ({
  page,
}) => {
  const run = Date.now().toString(36);
  const title = `Full card ${run}`;
  await openWorkspace(page);
  await page.getByRole('button', { name: '+ New board' }).click();
  await page.getByPlaceholder('Q4 launch, Bug triage…').fill(`E2E comfort ${run}`);
  await page.getByRole('button', { name: 'Create board' }).click();
  await page
    .locator('[data-boards]')
    .getByRole('link', { name: `E2E comfort ${run}` })
    .click();
  await expect(column(page, 'To do')).toBeVisible();
  const board = page.url();

  await test.step('the pane closes, and is closed from the first paint on', async () => {
    const pane = page.getByRole('navigation', { name: 'Main' });
    await page.getByRole('button', { name: 'Collapse the left pane' }).click();
    await expect(pane).toBeHidden();
    await expect(page.getByRole('button', { name: 'Open the left pane' })).toBeFocused();
    // Before any of the app's code runs, only the pre-paint script has.
    await page.route('**/*.js', (route) => route.abort());
    await page.reload({ waitUntil: 'commit' });
    await expect(page.locator('html')).toHaveAttribute('data-left', 'hidden');
    await page.unroute('**/*.js');
    await page.goto(board);
    await expect(column(page, 'To do')).toBeVisible();
    await expect(pane).toBeHidden();
    await page.getByRole('button', { name: 'Open the left pane' }).click();
    await expect(pane).toBeVisible();
    await page.reload();
    await expect(pane).toBeVisible();
  });

  await test.step('a card gets its list, priority, person, link and description at once', async () => {
    await page.getByRole('button', { name: 'Add card', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'New card' });
    await expect(form.getByLabel('Title')).toBeFocused();
    await form.getByLabel('Title').fill(title);
    await form.getByLabel('List').selectOption({ label: 'In progress' });
    await form.getByLabel('Priority').selectOption('urgent');
    await form.getByRole('button', { name: '+ Assign' }).click();
    await form.getByRole('button', { name: 'Olivia Owner' }).click();
    await form.getByLabel('Link address').fill(`https://example.com/${run}`);
    await form.locator('[contenteditable]').fill('Why this matters');
    const saved = page.waitForResponse((res) => /\/_server\/data\/createCard/.test(res.url()));
    await form.getByRole('button', { name: 'Add card' }).click();
    await expect(form).toBeHidden();
    expect((await saved).ok()).toBe(true);
    await page.reload();
    const made = card(column(page, 'In progress'), title);
    await expect(made).toContainText('urgent');
    await expect(made).toContainText(`example.com/${run}`);
    await expect(made.getByTitle('Assigned to Olivia Owner')).toBeVisible();
    // By its title: a link on the card is a link of its own.
    await made.getByText(title).click();
    await expect(page.getByRole('complementary')).toContainText('Why this matters');
  });

  await test.step('priority colours are off, then on, and stay on', async () => {
    const colour = () =>
      card(column(page, 'In progress'), title).evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      );
    const plain = await colour();
    await page.goto('/home/appearance');
    const colours = page.getByRole('switch', { name: 'Colour cards by priority' });
    await expect(colours).not.toBeChecked();
    const saved = page.waitForResponse((res) => /savePriorityColors/.test(res.url()));
    await colours.check();
    expect((await saved).ok()).toBe(true);
    await page.goto(board);
    await expect.poll(colour).not.toBe(plain);
    await page.goto('/home/appearance');
    await expect(colours).toBeChecked();
    const undone = page.waitForResponse((res) => /savePriorityColors/.test(res.url()));
    await colours.uncheck();
    await undone;
  });
});
