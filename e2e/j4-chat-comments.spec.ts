// J4: the conversation surfaces — board chat and card comments. One
// message and one comment, each with a real chip from the composer's
// autocomplete (@ a person, # a card), then the author's own edit and
// the two-step delete that leaves a tombstone.
//
// KNOWN BUG (reported on #154): a freshly posted message/comment keeps
// its PROVISIONAL client id in the live view (the durable echo never
// re-keys it; only a fresh load shows the DB id), so editing or
// deleting your own just-posted message sends the provisional id —
// the server answers 500 "Message not found" and the engine silently
// reverts the optimistic edit. The journeys below edit and delete
// after a full reload (the id-addressed actions then hit the durable
// row, exactly as when a user returns to a board), so they test the
// edit/delete machinery without tripping that bug.
import { expect, test } from '@playwright/test';

import { card, gotoHydrated, liveBoard } from './support/board';
import { authFile, BOARDS, USERS } from './support/seed';

test.use({ storageState: authFile('member') });

test('board chat: mention a member, edit, delete', async ({ page }) => {
  const run = Date.now().toString(36);
  const body = `J4 chat ${run}`;
  const edited = `${body} (updated)`;

  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  // Header controls live on the board's live main (see liveBoard).
  await liveBoard(page).getByTitle('Board chat').click();

  await test.step('send a message mentioning Vic', async () => {
    const composer = page.locator(
      '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
    );
    await composer.click();
    await composer.type(`${body} @`);
    // The mention menu's option: the display name, the email as the hint.
    await page.getByRole('button', { name: /^Vic Viewer viewer@/ }).click();
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    // The mention is a real chip: the user id travels, not the name.
    const row = page.locator('[data-msg-id]').filter({ hasText: body });
    await expect(row).toBeVisible();
    await expect(row.locator(`.orb-mention[data-user-id="${USERS.vic}"]`)).toHaveText(
      '@Vic Viewer',
    );
  });

  // A full load: the chat re-opens from the durable snapshot — and the
  // row carries its DB id (see the known-bug note above).
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await liveBoard(page).getByTitle('Board chat').click();

  await test.step('the author edits her own message', async () => {
    const row = page.locator('[data-msg-id]').filter({ hasText: body });
    await expect(row).toBeVisible();
    await row.getByTitle('Edit message').click();
    const editor = page.locator('[data-placeholder="Edit message…"]');
    await editor.click();
    // Replace the whole draft: the contenteditable holds text + chip.
    await editor.press('ControlOrMeta+a');
    await editor.type(edited);
    await row.getByRole('button', { name: 'Save', exact: true }).click();
    const editedRow = page.locator('[data-msg-id]').filter({ hasText: edited });
    await expect(editedRow).toBeVisible();
    await expect(editedRow.getByText('(edited)')).toBeVisible();
    // The whole draft was replaced — the mention chip is gone.
    await expect(editedRow.locator('.orb-mention')).toHaveCount(0);
  });

  await test.step('delete leaves a tombstone, not silence', async () => {
    const row = page.locator('[data-msg-id]').filter({ hasText: edited });
    // Scoped to THIS message: earlier runs may have left other
    // tombstones in the seeded board's chat.
    const id = await row.getAttribute('data-msg-id');
    await row.getByTitle('Delete message').click();
    await row.getByRole('button', { name: 'Delete?' }).click();
    await expect(
      page.locator(`[data-msg-id="${id}"]`).getByText('You deleted this message'),
    ).toBeVisible();
    await expect(page.locator(`[data-msg-id="${id}"]`)).not.toContainText(edited);
  });
});

test('card comments: cite a card, edit, delete', async ({ page }) => {
  const run = Date.now().toString(36);
  const body = `J4 comment ${run}`;
  const edited = `${body} (updated)`;

  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await card(page, 'Seed card 1').click();
  const drawer = page.getByRole('complementary');
  await expect(drawer.getByText(/^💬 Chat · /)).toBeVisible();

  await test.step('comment citing the next card', async () => {
    const composer = drawer.locator(
      '[data-placeholder="Write a comment… markdown, @ to mention, # to cite a card"]',
    );
    await composer.click();
    await composer.type(`${body} about #`);
    // The citation menu: the card's number with its title as the hint.
    await page.getByRole('button', { name: '#2 Seed card 2', exact: true }).click();
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    // The rendered citation names the card, not just its number.
    const row = drawer.locator('[data-comment-id]').filter({ hasText: body });
    await expect(row).toBeVisible();
    await expect(row.locator('.orb-card-ref')).toHaveText('Roadmap › Seed card 2');
  });

  // Fresh load (see the known-bug note at the top of this file).
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await card(page, 'Seed card 1').click();

  await test.step('the author edits her own comment', async () => {
    const row = page
      .getByRole('complementary')
      .locator('[data-comment-id]')
      .filter({ hasText: body });
    await expect(row).toBeVisible();
    await row.getByTitle('Edit comment').click();
    const editor = page.getByRole('complementary').locator('[data-placeholder="Edit comment…"]');
    await editor.click();
    await editor.press('ControlOrMeta+a');
    await editor.type(edited);
    await row.getByRole('button', { name: 'Save', exact: true }).click();
    const editedRow = page
      .getByRole('complementary')
      .locator('[data-comment-id]')
      .filter({ hasText: edited });
    await expect(editedRow).toBeVisible();
  });

  await test.step('delete leaves a tombstone', async () => {
    const drawer2 = page.getByRole('complementary');
    const row = drawer2.locator('[data-comment-id]').filter({ hasText: edited });
    // Scoped to THIS comment: earlier runs may have left other
    // tombstones on the seeded card.
    const id = await row.getAttribute('data-comment-id');
    await row.getByTitle('Delete comment').click();
    await row.getByRole('button', { name: 'Delete?' }).click();
    await expect(
      drawer2.locator(`[data-comment-id="${id}"]`).getByText('You deleted this comment'),
    ).toBeVisible();
  });
});
