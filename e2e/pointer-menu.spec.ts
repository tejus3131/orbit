// The menu at the pointer: a right-click on a card or a message, and a click on
// a web link. And where a quote leads: the row it lands on is tinted.
import { column, gotoHydrated } from './support/board';
import { authFile, WORKSPACE_ALPHA } from './support/seed';
import { stackQuery } from './support/stack';
import { expect, test } from './support/test';

test.use({ storageState: authFile('owner'), viewport: { width: 1280, height: 800 } });

/** One call as Olivia's agent, the way the MCP function makes it. */
function agent(op: string, args: object): Record<string, string> {
  const [row] = stackQuery(
    `set role service_role; select public.mcp_exec('5eed0000-0000-4000-8000-000000000001', '${op}', '${JSON.stringify(args)}'::jsonb) -> 'data'`,
  ).filter((line) => line.startsWith('{'));
  return JSON.parse(row!) as Record<string, string>;
}

test('right-click acts on a card and a message, a link asks first', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const run = Date.now().toString(36);
  const { board_id } = agent('create_board', {
    name: `E2E menu ${run}`,
    workspace_id: WORKSPACE_ALPHA,
  });
  const { list_id } = agent('create_list', { board_id, name: 'Queue' });
  agent('create_list', { board_id, name: 'Shipped' });
  const { card_id } = agent('create_card', { list_id, title: `Menu ${run}` });
  await gotoHydrated(page, `/b/${board_id}`);
  const face = page.locator(`article[data-card-id="${card_id}"]`);
  const menu = page.locator('[data-pointer-menu]');
  const group = page.locator('[data-pointer-submenu]');
  const item = (name: string) => menu.or(group).getByText(name, { exact: true });

  await test.step('a card: people, priority and its list, without opening it', async () => {
    await face.click({ button: 'right' });
    await expect(item('Open in a new tab')).toBeVisible();
    // Resting on it is enough.
    await item('Assign').hover();
    await item('Mia Member').click();
    await expect(face.getByTitle('Assigned to Mia Member')).toBeVisible();
    // Open still, for a second person; the next group takes its place.
    await expect(item('Mia Member')).toBeVisible();
    await item('Priority').hover();
    await expect(item('Mia Member')).toBeHidden();
    await item('High').click();
    await expect(face).toContainText(/high/i);
    await expect(menu).toBeHidden();
    await face.click({ button: 'right' });
    await item('Move to').hover();
    await item('Shipped').click();
    await expect(column(page, 'Shipped').locator(`[data-card-id="${card_id}"]`)).toBeVisible();
    await expect(page).not.toHaveURL(/card=/);
  });

  await test.step('the keyboard steps into a group and out again', async () => {
    await face.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Priority' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(group.getByRole('menuitemcheckbox', { name: 'None' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(group).toBeHidden();
    await expect(menu.getByRole('menuitem', { name: 'Priority' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });

  await test.step('a click beside it closes it, and does nothing else', async () => {
    await face.click({ button: 'right' });
    await expect(menu).toBeVisible();
    await page.mouse.click(700, 700);
    await expect(menu).toBeHidden();
  });

  await test.step('a list, a board in the side panel, and the page have theirs', async () => {
    await column(page, 'Queue').getByRole('button', { name: 'Options for Queue' }).waitFor();
    await column(page, 'Queue').click({ button: 'right', position: { x: 100, y: 130 } });
    await item('New card').click();
    await expect(page.getByRole('dialog', { name: 'New card' })).toContainText('Queue');
    await page.keyboard.press('Escape');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: `E2E menu ${run}` })
      .click({ button: 'right' });
    await expect(item('Copy link')).toBeVisible();
    await page.keyboard.press('Escape');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByText('Direct messages', { exact: true })
      .click({ button: 'right' });
    await expect(item('Reload')).toBeVisible();
    await item('Search or jump').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await page.goto(`/b/${board_id}?chat=1`);
  const box = page.locator('[data-placeholder^="Message "]');
  const row = (text: string) => page.locator('[data-msg-id]').filter({ hasText: text }).last();
  await test.step('a message: the same actions as its buttons', async () => {
    await box.click();
    await page.keyboard.type(`first ${run}`);
    await page.keyboard.press('Enter');
    await expect(row(`first ${run}`)).toBeVisible();
    await row(`first ${run}`).locator('.orb-bubble').click({ button: 'right' });
    await item('Copy text').click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(`first ${run}`);
    await row(`first ${run}`).locator('.orb-bubble').click({ button: 'right' });
    await item('Reply').click();
    await expect(box).toBeFocused();
    await page.keyboard.type(`answer ${run} https://example.com/${run} `);
    await page.keyboard.press('Enter');
    await expect(row(`answer ${run}`).locator('[data-quote]')).toBeVisible();
  });

  await test.step('the keyboard gets there, and pointing at a message opens nothing', async () => {
    // The first one, not the answer that quotes it.
    const first = page
      .locator('[data-msg-id]')
      .filter({ hasText: `first ${run}` })
      .first();
    const actions = first.getByRole('button', { name: 'Actions for this message' });
    await actions.focus();
    await page.keyboard.press('Enter');
    await expect(item('Edit')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(actions).toBeFocused();
    await page.keyboard.press('Enter');
    await item('Edit').click();
    const edit = page.locator('[data-placeholder="Edit message"]');
    await expect(edit).toBeFocused();
    // Each hint belongs to its own button.
    await edit.hover();
    await page.mouse.wheel(0, 0);
    await expect(page.locator('[role=tooltip]').filter({ visible: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Cancel' }).click();
  });

  await test.step('a quote leads to its message, which is tinted', async () => {
    await row(`answer ${run}`).locator('[data-quote]').click();
    await expect(page.locator('.orb-chat-anchor')).toContainText(`first ${run}`);
    await expect(page.locator('.orb-chat-anchor')).toHaveCount(0);
  });

  await test.step('a web link asks first, and opens beside the page', async () => {
    await context.route('https://example.com/**', (route) => route.fulfill({ body: 'there' }));
    await row(`answer ${run}`)
      .getByRole('link', { name: /example/ })
      .click();
    await expect(menu).toContainText(`https://example.com/${run}`);
    const tab = context.waitForEvent('page');
    await item('Open in a new tab').click();
    await expect(await tab).toHaveURL(`https://example.com/${run}`);
    await expect(page).toHaveURL(new RegExp(board_id!));
  });
});
