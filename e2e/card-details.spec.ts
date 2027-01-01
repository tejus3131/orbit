// The open card's facts: people, tags and links are picked from the same list,
// with the keyboard alone, and leaving that list never leaves the card.
import { expect, test } from './support/test';

import { column, gotoHydrated } from './support/board';
import { authFile, WORKSPACE_ALPHA } from './support/seed';
import { stackQuery } from './support/stack';

test.use({ storageState: authFile('owner'), viewport: { width: 1280, height: 800 } });

/** One call as Olivia's agent, the way the MCP function makes it. */
function agent(op: string, args: object): Record<string, string> {
  const [row] = stackQuery(
    `set role service_role; select public.mcp_exec('5eed0000-0000-4000-8000-000000000001', '${op}', '${JSON.stringify(args)}'::jsonb) -> 'data'`,
  ).filter((line) => line.startsWith('{'));
  return JSON.parse(row!) as Record<string, string>;
}

test('people, tags and links are picked with the keyboard, and stay', async ({ page }) => {
  const run = Date.now().toString(36);
  const { board_id } = agent('create_board', {
    name: `E2E details ${run}`,
    workspace_id: WORKSPACE_ALPHA,
  });
  const { list_id } = agent('create_list', { board_id, name: 'Queue' });
  const { card_id } = agent('create_card', { list_id, title: `Details ${run}` });
  await gotoHydrated(page, `/b/${board_id}?card=${card_id}`);
  const drawer = page.getByRole('complementary', { name: 'Card' });

  await test.step('two people, one after the other', async () => {
    const add = drawer.getByRole('button', { name: 'Add people' });
    await add.focus();
    await page.keyboard.press('Enter');
    const field = drawer.getByRole('combobox', { name: 'Add people' });
    await expect(field).toBeFocused();
    await page.keyboard.type('mia');
    await expect(drawer.getByRole('option', { name: 'Mia Member' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(drawer.getByTitle('Unassign Mia Member')).toBeVisible();
    // Still open, and empty again.
    await expect(field).toHaveValue('');
    await expect(drawer.getByRole('option', { name: 'Mia Member' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.type('adam');
    await page.keyboard.press('Enter');
    await expect(drawer.getByTitle('Unassign Adam Admin')).toBeVisible();
    // Esc closes the list, not the card.
    await page.keyboard.press('Escape');
    await expect(field).toBeHidden();
    await expect(add).toBeFocused();
    await expect(drawer).toBeVisible();
  });

  await test.step('a tag that did not exist', async () => {
    await drawer.getByRole('button', { name: 'Add a tag' }).click();
    await expect(drawer.getByRole('combobox', { name: 'Add a tag' })).toBeFocused();
    await page.keyboard.type(`pick ${run}`);
    await page.keyboard.press('Enter');
    await expect(drawer.getByTitle(`Remove #pick-${run}`)).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('a link: a wrong one is explained, a pasted one is taken on leaving', async () => {
    await drawer.getByRole('button', { name: 'Add a link' }).click();
    await expect(drawer.getByRole('combobox', { name: 'Add a link' })).toBeFocused();
    await page.keyboard.type('nonsense');
    await page.keyboard.press('Enter');
    await expect(drawer.getByRole('alert')).toContainText('https://');
    await drawer.getByRole('combobox', { name: 'Add a link' }).fill(`https://example.com/${run}`);
    await expect(drawer.getByRole('alert')).toHaveCount(0);
    await drawer.getByRole('textbox', { name: 'Title' }).click();
    await expect(drawer.getByRole('link', { name: `example.com/${run}` })).toBeVisible();
  });

  await test.step('a priority shows on the card at once', async () => {
    await drawer.getByLabel('Priority').selectOption('high');
    await expect(column(page, 'Queue').getByText('high')).toBeVisible();
  });

  await test.step('it is all there again after a reload', async () => {
    await expect
      .poll(() =>
        stackQuery(
          `select (select count(*) from public.card_assignees where card_id = '${card_id}') || ' ' || (select count(*) from public.card_tags where card_id = '${card_id}') || ' ' || (select priority from public.cards where id = '${card_id}')`,
        ),
      )
      .toEqual(['2 1 high']);
    await page.reload();
    await expect(drawer.getByTitle('Unassign Mia Member')).toBeVisible();
    await expect(drawer.getByTitle(`Remove #pick-${run}`)).toBeVisible();
    await expect(drawer.getByRole('link', { name: `example.com/${run}` })).toBeVisible();
    await expect(drawer.getByLabel('Priority')).toHaveValue('high');
    // A name leads to the person's page.
    await drawer.getByRole('link', { name: 'Mia Member' }).click();
    await expect(page).toHaveURL(/\/[up]\//);
  });
});

test('taking access away asks first, and the list keeps what they have', async ({ page }) => {
  const run = Date.now().toString(36);
  const { board_id } = agent('create_board', {
    name: `E2E access ${run}`,
    workspace_id: WORKSPACE_ALPHA,
  });
  await gotoHydrated(page, `/b/${board_id}`);
  await page.getByRole('button', { name: 'Board settings' }).click();
  const vic = page.getByLabel('Access for Vic Viewer');
  await expect(vic).toHaveValue('');
  await vic.selectOption('view');
  await expect(vic).toHaveValue('view');
  await vic.selectOption('');
  const ask = page.getByRole('dialog', { name: 'Remove access for Vic Viewer?' });
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(vic).toHaveValue('view');
  await vic.selectOption('');
  await ask.getByRole('button', { name: 'Remove access' }).click();
  await expect(vic).toHaveValue('');
});
