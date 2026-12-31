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
    await form.getByRole('button', { name: 'Add people' }).click();
    await form.getByRole('option', { name: 'Olivia Owner' }).click();
    await page.keyboard.press('Escape');
    await expect(form.getByRole('button', { name: 'Add people' })).toBeFocused();
    // Not sent with Enter: leaving the field takes the address in.
    await form.getByRole('button', { name: 'Add a link' }).click();
    await form.getByPlaceholder('Paste a link…').fill(`https://example.com/${run}`);
    // Enter, a paste, the buttons and undo, all as a person does them.
    const text = form.locator('[contenteditable]');
    await text.click();
    await page.keyboard.type('Why this matters');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await text.evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'one\n  - <b>two</b>\nthree');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    });
    // The browser keeps one new line at the end, for the caret.
    await expect(text).toHaveJSProperty(
      'textContent',
      'Why this matters\n\none\n  - <b>two</b>\nthree\n',
    );
    for (const _ of 'three') await page.keyboard.press('Shift+ArrowLeft');
    await form.getByRole('button', { name: 'Bold' }).click();
    await expect(text).toContainText('**three**');
    await page.keyboard.press('ControlOrMeta+b');
    await expect(text).not.toContainText('**');
    await page.keyboard.press('ControlOrMeta+b');
    await form.getByRole('button', { name: 'Bullets' }).click();
    await expect(text).toContainText('- **three**');
    await form.getByRole('tab', { name: 'Preview' }).click();
    const preview = form.getByRole('tabpanel');
    await expect(preview.locator('li strong', { hasText: 'three' })).toBeVisible();
    await expect(text).toBeHidden();
    await form.getByRole('tab', { name: 'Write' }).click();
    await expect(text).toBeFocused();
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

    // Looking at the preview is not leaving the editor, which would save it.
    const drawer = page.getByRole('complementary');
    await drawer.getByRole('button', { name: 'Edit', exact: true }).click();
    await drawer.getByRole('tab', { name: 'Preview' }).first().click();
    await drawer.locator('[data-markdown-preview]').click();
    await expect(drawer.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await drawer.getByRole('button', { name: 'Cancel' }).click();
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

test('a name with brackets stays whole: in the menu, sent, and edited again', async ({ page }) => {
  const run = Date.now().toString(36);
  const name = `[Q1] Plan ]x (UK) ${run}`;
  await openWorkspace(page);
  await page.getByRole('button', { name: '+ New board' }).click();
  await page.getByPlaceholder('Q4 launch, Bug triage…').fill(name);
  await page.getByRole('button', { name: 'Create board' }).click();
  await page.locator('[data-boards]').getByRole('link', { name }).click();
  await expect(column(page, 'To do')).toBeVisible();
  await page.getByTitle('Board chat').filter({ visible: true }).click();

  const composer = page.locator('[data-placeholder^="Message the board"]');
  await composer.click();
  await page.keyboard.type(`look at #${run}`);
  await page.getByRole('button', { name: `${name} · board` }).click();
  await expect(composer.locator('.orb-chip')).toHaveText(name);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const row = page.locator('[data-msg-id]').filter({ hasText: 'look at' });
  await expect(row.locator('.orb-board-ref')).toHaveText(name);

  await row.getByTitle('Edit message').click();
  const edit = page.locator('[data-placeholder="Edit message…"]');
  await expect(edit.locator('.orb-chip')).toHaveText(name);
  // At the start: a caret beside a chip lands differently per platform.
  await edit.click({ position: { x: 16, y: 16 } });
  await page.keyboard.press('Home');
  await page.keyboard.type('today ');
  await expect(edit).toContainText('today look at');
  await page.locator('[data-msg-id]').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row.getByText('(edited)')).toBeVisible();
  await expect(row.locator('.orb-board-ref')).toHaveText(name);
  await expect(row).toContainText('today');
});
