// Answering a message: the quote, the notice to whoever wrote it, and links
// that lead to one message.
import { gotoHydrated } from './support/board';
import { BOARDS, authFile } from './support/seed';
import { stackQuery } from './support/stack';
import { expect, test } from './support/test';

test.use({ storageState: authFile('owner'), viewport: { width: 1280, height: 860 } });

test('an answer quotes, tells the writer and can be linked', async ({ page, browser, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const run = `qt${Date.now().toString(36)}`;
  const board = `/b/${BOARDS.roadmap}`;
  await gotoHydrated(page, `${board}?chat=1`);
  const other = await browser.newContext({ storageState: authFile('member') });
  const mia = await other.newPage();
  await gotoHydrated(mia, `${board}?chat=1`);
  const row = (on: typeof page, text: string) =>
    on.locator('[data-msg-id]').filter({ hasText: text }).last();

  await test.step('Mia writes, Olivia answers', async () => {
    const box = mia.locator('[data-placeholder^="Message "]');
    await box.click();
    await mia.keyboard.type(`${run} shall we ship?`);
    await box.press('Enter');
    await expect(row(page, run)).toBeVisible();
    await row(page, run).hover();
    await row(page, run).getByRole('button', { name: 'Reply' }).click();
    await expect(page.locator('[data-reply-to]')).toContainText('shall we ship?');
    await expect(page.locator('[data-placeholder^="Message "]')).toBeFocused();
    await page.keyboard.type(`yes ${run}`);
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-reply-to]')).toHaveCount(0);
    await expect(row(page, `yes ${run}`).locator('[data-quote]')).toContainText('Mia Member');
    await expect(row(mia, `yes ${run}`).locator('[data-quote]')).toContainText('shall we ship?');
  });

  await test.step('Mia is told once, as an answer', async () => {
    await expect
      .poll(() =>
        stackQuery(
          `select e.kind from public.notifications n join public.events e on e.id = n.event_id where e.detail->>'body' = 'yes ${run}'`,
        ),
      )
      .toEqual(['reply']);
  });

  await test.step('a copied link names the message and leads to it', async () => {
    await row(page, `yes ${run}`).hover();
    await row(page, `yes ${run}`).getByRole('button', { name: 'Copy link' }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toContain(new URL(page.url()).origin);
    await mia.goto(link);
    await expect(row(mia, `yes ${run}`)).toBeInViewport();
    const box = page.locator('[data-placeholder^="Message "]');
    await box.click();
    await page.keyboard.press('ControlOrMeta+v');
    await expect(box.locator('.orb-chip, .orb-mention')).toBeVisible();
    await expect(box).not.toContainText('http');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
  });

  await test.step('a deleted original gives nothing away', async () => {
    await row(mia, 'shall we ship?').first().hover();
    const original = mia
      .locator('[data-msg-id]')
      .filter({ hasText: `${run} shall` })
      .first();
    await original.hover();
    await original.getByRole('button', { name: 'Delete message' }).click();
    await mia
      .getByRole('dialog')
      .getByRole('button', { name: /Delete/ })
      .click();
    await expect(row(page, `yes ${run}`).locator('[data-quote]')).toContainText('was deleted');
    await expect(row(page, `yes ${run}`).locator('[data-quote]')).not.toContainText('ship');
  });
  await other.close();
});
