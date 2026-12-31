// A file in a chat and on a card: added, sent, seen by somebody else, removed.
import { gotoHydrated } from './support/board';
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

const PDF = {
  name: 'Launch plan.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n%%EOF'),
};

test('files in a chat and on a card', async ({ page, browser }) => {
  const run = Date.now().toString(36);
  const { board_id } = agent('create_board', {
    name: `E2E files ${run}`,
    workspace_id: WORKSPACE_ALPHA,
  });
  const { list_id } = agent('create_list', { board_id, name: 'Queue' });
  const { card_id } = agent('create_card', { list_id, title: `Files ${run}` });
  await gotoHydrated(page, `/b/${board_id}?chat=1`);
  const tray = page.getByRole('list', { name: 'Files to send' });
  const send = page.getByRole('button', { name: 'Send', exact: true });

  await test.step('a pasted picture and a PDF go with one message', async () => {
    await page.locator('[data-placeholder^="Message "]').click();
    await page.keyboard.type(`look ${run}`);
    // A picture from the clipboard, 1600 wide.
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1600;
      canvas.height = 900;
      const pen = canvas.getContext('2d')!;
      pen.fillStyle = '#3b6d9a';
      pen.fillRect(0, 0, 1600, 900);
      pen.fillStyle = '#f4c542';
      pen.arc(800, 450, 260, 0, 7);
      pen.fill();
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!)));
      const data = new DataTransfer();
      data.items.add(new File([blob], 'sketch.png', { type: 'image/png' }));
      document.activeElement!.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await page.locator('form input[type="file"]').setInputFiles(PDF);
    await expect(tray.getByRole('listitem')).toHaveCount(2);
    await expect(send).toBeEnabled();
    await send.click();
    await expect(tray).toBeHidden();
    const row = page.locator('[data-msg-id]').filter({ hasText: `look ${run}` });
    await expect(row.getByRole('img', { name: 'sketch.png' })).toBeVisible();
    await expect(row.getByRole('link', { name: /Launch plan\.pdf/ })).toBeVisible();
    await expect(row).not.toContainText('file:');
  });

  await test.step('it is not a file Orbit takes', async () => {
    await page
      .locator('form input[type="file"]')
      .setInputFiles({ name: 'run.exe', mimeType: 'application/x-exe', buffer: Buffer.from('x') });
    await expect(page.getByText(/only images, PDFs, videos and audio/)).toBeVisible();
    await expect(tray).toBeHidden();
  });

  await test.step('a colleague sees them', async () => {
    const context = await browser.newContext({ storageState: authFile('admin') });
    const other = await context.newPage();
    await gotoHydrated(other, `/b/${board_id}?chat=1`);
    const picture = other.getByRole('img', { name: 'sketch.png' });
    await expect(picture).toBeVisible();
    await expect
      .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(1600);
    const pdf = other.getByRole('link', { name: /Launch plan\.pdf/ });
    const answer = await other.request.get((await pdf.getAttribute('href'))!);
    expect(answer.headers()['content-type']).toContain('application/pdf');
    await context.close();
  });

  await test.step('one on a card, and off again', async () => {
    await page.goto(`/b/${board_id}?card=${card_id}`);
    const files = page.locator('section').filter({ hasText: /^Files/ });
    await files.locator('input[type="file"]').setInputFiles(PDF);
    await expect(files.getByRole('link', { name: /Launch plan\.pdf/ })).toBeVisible();
    await page.reload();
    await expect(files.getByRole('link', { name: /Launch plan\.pdf/ })).toBeVisible();
    await files.getByRole('button', { name: 'Remove Launch plan.pdf' }).click();
    await page.getByRole('button', { name: 'Remove file' }).click();
    await expect(files.getByRole('link', { name: /Launch plan\.pdf/ })).toHaveCount(0);
  });
});
