// The text box shows its formats while you type, and keeps Markdown behind it.
import { gotoHydrated } from './support/board';
import { BOARDS, authFile } from './support/seed';
import { stackQuery } from './support/stack';
import { expect, test } from './support/test';

test.use({ storageState: authFile('owner'), viewport: { width: 1280, height: 860 } });

const stored = (needle: string) =>
  stackQuery(
    `select replace(body, chr(10), '|') from public.messages where body like '%${needle}%' order by created_at desc limit 1`,
  )[0];

test('a message: formats, a link from the dialog, sent and edited', async ({ page }) => {
  const run = `tb${Date.now().toString(36)}`;
  const board = `/b/${BOARDS.roadmap}`;
  await gotoHydrated(page, `${board}?chat=1`);
  const box = page.locator('[data-placeholder^="Message "]');
  const form = page.locator('form').filter({ has: box });
  const tools = form.getByRole('toolbar', { name: 'Formatting' });
  await box.click();
  await expect(tools).toBeVisible();

  await test.step('nothing to switch, and no line of keys', async () => {
    await expect(form.getByText('Preview')).toHaveCount(0);
    await expect(form.getByText('Enter to send')).toHaveCount(0);
  });

  await test.step('Markdown turns into its look, a button does the same', async () => {
    await page.keyboard.type(`${run} **loud** `);
    await expect(box.locator('strong')).toHaveText('loud');
    await tools.getByRole('button', { name: 'Italic' }).click();
    await expect(tools.getByRole('button', { name: 'Italic' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.keyboard.type('soft');
    await tools.getByRole('button', { name: 'Italic' }).click();
    await page.keyboard.type(' ');
    await expect(box.locator('em')).toHaveText('soft');
    await expect(box).not.toContainText('*');
  });

  await test.step('a link has its words and its address', async () => {
    await tools.getByRole('button', { name: 'Link' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a link' });
    await dialog.getByLabel('Text').fill('the plan');
    await dialog.getByLabel('Link').fill('javascript:alert(1)');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await dialog.getByLabel('Link').fill('example.com/plan');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    await expect(box.locator('a')).toHaveText('the plan');
    await expect(box).toBeFocused();
  });

  await test.step('and can be changed later', async () => {
    await box.locator('a').click();
    await page.getByRole('button', { name: 'Edit', exact: true }).last().click();
    const dialog = page.getByRole('dialog', { name: 'Edit link' });
    await expect(dialog.getByLabel('Text')).toHaveValue('the plan');
    await dialog.getByLabel('Text').fill('the new plan');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(box.locator('a')).toHaveText('the new plan');
  });

  await test.step('Enter sends it as Markdown', async () => {
    await box.press('Enter');
    await expect(box).toHaveText('');
    const row = page.locator('[data-msg-id]').filter({ hasText: run }).last();
    await expect(row.locator('strong')).toHaveText('loud');
    await expect(row.getByRole('link', { name: 'the new plan' })).toHaveAttribute(
      'href',
      'https://example.com/plan',
    );
    await expect
      .poll(() => stored(run))
      .toBe(`${run} **loud** _soft_ [the new plan](https://example.com/plan)`);
  });
});
