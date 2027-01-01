// Direct messages and channels: writing to each other live, unread counts, who
// is told, and who is shut out.
import { gotoHydrated } from './support/board';
import { messageMenu } from './support/message';
import { BOARDS, WORKSPACE_ALPHA, authFile } from './support/seed';
import { stackQuery } from './support/stack';
import { expect, test } from './support/test';

test.use({ storageState: authFile('owner'), viewport: { width: 1280, height: 860 } });

const HOME = `/w/${WORKSPACE_ALPHA}/people`;

test('a direct message reaches the other person, and only them', async ({ page, browser }) => {
  const run = `dm${Date.now().toString(36)}`;
  const other = await browser.newContext({ storageState: authFile('member') });
  const mia = await other.newPage();
  await gotoHydrated(page, HOME);
  await gotoHydrated(mia, HOME);

  await test.step('Olivia writes to Mia', async () => {
    await page.getByRole('button', { name: 'New message' }).click();
    const dialog = page.getByRole('dialog', { name: 'New message' });
    await dialog.getByRole('combobox', { name: 'To' }).fill('mia');
    await dialog.getByRole('option', { name: /Mia Member/ }).click();
    await dialog.getByRole('button', { name: 'Open conversation' }).click();
    await expect(page).toHaveURL(/\/w\/[^/]+\/c\//);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mia Member');
    const box = page.locator('[data-placeholder^="Message "]');
    await box.click();
    await page.keyboard.type(`${run} are you there?`);
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-msg-id]').filter({ hasText: run })).toBeVisible();
  });
  const address = new URL(page.url()).pathname;

  await test.step('Mia is told at once, wherever she is, in her list too', async () => {
    const said = mia.getByRole('button', { name: new RegExp(`sent you a message ${run}`) });
    await expect(said).toBeVisible();
    await mia.locator('button[title="Notifications"]').click();
    const row = mia.locator('[data-inbox-row]').filter({ hasText: run });
    await expect(row).toContainText('Olivia Owner sent you a message');
    await row.getByTitle('Mark as read').click();
    await mia.locator('button[title="Notifications"]').click();
  });

  await test.step('Mia sees it come in, opens it and answers', async () => {
    const list = mia.getByRole('list', { name: 'Direct messages' });
    const row = list.getByRole('link', { name: /Olivia Owner/ });
    await expect(row).toContainText('unread');
    await row.click();
    await expect(mia.locator('[data-msg-id]').filter({ hasText: run })).toBeVisible();
    await expect(row).not.toContainText('unread');
    await messageMenu(mia.locator('[data-msg-id]').filter({ hasText: run }).last(), 'Reply');
    await mia.keyboard.type(`${run} here`);
    await mia.keyboard.press('Enter');
    const answer = page.locator('[data-msg-id]').filter({ hasText: `${run} here` });
    await expect(answer).toBeVisible();
    await expect(answer.locator('[data-quote]')).toContainText('are you there?');
  });

  await test.step('in sight behind another window, she is told and nothing is read', async () => {
    const away = (gone: boolean) =>
      mia.evaluate((value) => {
        document.hasFocus = () => !value;
        window.dispatchEvent(new Event(value ? 'blur' : 'focus'));
      }, gone);
    const row = mia
      .getByRole('list', { name: 'Direct messages' })
      .getByRole('link', { name: /Olivia Owner/ });
    // A browser that never says whether it takes pushes must not keep it back.
    await mia.evaluate(() => {
      PushManager.prototype.getSubscription = () => new Promise(() => {});
    });
    await away(true);
    await page.locator('[data-placeholder^="Message "]').click();
    await page.keyboard.type(`${run} still there?`);
    await page.keyboard.press('Enter');
    await expect(
      mia.getByRole('button', { name: new RegExp(`sent you a message ${run} still`) }),
    ).toBeVisible();
    await expect(row).toContainText('unread');
    await away(false);
    await expect(row).not.toContainText('unread');
  });

  await test.step('a third person cannot open it', async () => {
    const third = await browser.newContext({ storageState: authFile('admin') });
    const ada = await third.newPage();
    await gotoHydrated(ada, address);
    await expect(ada.getByText('you are not in it')).toBeVisible();
    await third.close();
  });

  await test.step('a message she links to can be read where the link is', async () => {
    const answer = page.locator('[data-msg-id]').filter({ hasText: `${run} here` });
    const link = `${new URL(page.url()).origin}${address}`;
    const said = `${link}?chat=${await answer.getAttribute('data-msg-id')}`;
    await gotoHydrated(page, `/b/${BOARDS.roadmap}?chat=1`);
    await page.locator('[data-placeholder^="Message "]').click();
    await page.keyboard.insertText(`from ${link} see ${said}`);
    await page.keyboard.press('Enter');
    const shared = page.locator('[data-shared-message]').filter({ hasText: `${run} here` });
    await expect(shared.getByRole('link', { name: 'Open in a direct message' })).toBeVisible();

    const third = await browser.newContext({ storageState: authFile('admin') });
    const ada = await third.newPage();
    await gotoHydrated(ada, `/b/${BOARDS.roadmap}?chat=1`);
    const row = ada.locator('[data-msg-id]').filter({ hasText: `${run} here` });
    await expect(row.locator('[data-shared-message]')).toContainText('From a direct message');
    await expect(row.locator('[data-shared-message]').getByRole('link')).toHaveCount(0);
    await expect(row).toContainText('from private conversation see a message');
    await third.close();
    await shared.getByRole('link', { name: 'Open in a direct message' }).click();
    await expect(page).toHaveURL(new RegExp(`${address}\\?chat=`));
  });
  await other.close();
});

test('a channel is made, found, joined, named in the bell and archived', async ({
  page,
  browser,
}) => {
  const run = `ch${Date.now().toString(36)}`;
  const other = await browser.newContext({ storageState: authFile('member') });
  const mia = await other.newPage();
  await gotoHydrated(page, HOME);
  await gotoHydrated(mia, `/w/${WORKSPACE_ALPHA}/channels`);

  await test.step('Olivia makes an open channel', async () => {
    await page.getByRole('button', { name: 'New channel' }).click();
    const dialog = page.getByRole('dialog', { name: 'New channel' });
    await dialog.getByLabel('Name').fill(run);
    await dialog.getByLabel('Topic (optional)').fill('What we ship next');
    await dialog.getByRole('button', { name: 'Create channel' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(run);
    await expect(
      page.getByRole('navigation', { name: 'You are here' }).getByTitle('What we ship next'),
    ).toBeVisible();
  });

  await test.step('Mia finds it, reads it and joins', async () => {
    const row = mia.locator('main li').filter({ hasText: run });
    await expect(row).toBeVisible();
    await row.getByRole('link').click();
    await expect(mia.getByText('You are reading a channel you have not joined.')).toBeVisible();
    await mia.getByRole('button', { name: 'Join channel' }).click();
    await expect(mia.locator('[data-placeholder^="Message "]')).toBeVisible();
    await expect(
      mia.getByRole('list', { name: 'Channels' }).getByRole('link', { name: run }),
    ).toBeVisible();
  });

  await test.step('naming someone who is elsewhere rings their bell', async () => {
    await gotoHydrated(mia, HOME);
    const box = page.locator('[data-placeholder^="Message "]');
    await box.click();
    await page.keyboard.type('@Mia');
    await page
      .getByRole('button', { name: /Mia Member/ })
      .last()
      .click();
    await page.keyboard.type(` look at ${run}`);
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        stackQuery(
          `select e.kind from public.notifications n join public.events e on e.id = n.event_id join public.channels c on c.id = e.channel_id where c.name = '${run}'`,
        ),
      )
      .toEqual(['mention']);
    await mia.locator('button[title="Notifications"]').click();
    const note = mia.getByText(`mentioned you in #${run}`).first();
    await expect(note).toBeVisible();
    await note.click();
    await expect(
      mia.locator('[data-msg-id]').filter({ hasText: `look at ${run}` }),
    ).toBeInViewport();
  });

  await test.step('an archived channel can only be read', async () => {
    await page.getByRole('button', { name: /conversation actions$/ }).click();
    await page.getByRole('menuitem', { name: 'Archive channel…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive channel' }).click();
    await expect(page.getByText('This channel is archived.')).toBeVisible();
    await expect(mia.getByText('This channel is archived.')).toBeVisible();
  });
  await other.close();
});
