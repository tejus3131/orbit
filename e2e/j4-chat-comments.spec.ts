// J4: the conversation surfaces — board chat and card comments. One
// message and one comment, each with a real chip from the composer's
// autocomplete (@ a person, # a card), then the author's own edit and
// the two-step delete that leaves a tombstone.
//
// #230: both journeys edit and delete IMMEDIATELY after posting — inside
// the provisional-id window. A just-posted row carries its client temp
// id until the durable echo swaps it; the edit/delete op queues behind
// the create and sends the durable id, and the guarded row swaps
// identity in place (client_op keyed) instead of duplicating. No reload
// anywhere — persistence is asserted in the same frame the user acted.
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

  await test.step('the author edits her just-posted message (no reload)', async () => {
    const row = page.locator('[data-msg-id]').filter({ hasText: body });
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
    const messages = page.locator('[data-msg-id]');
    const tombstones = messages.filter({ hasText: 'You deleted this message' });
    // Earlier runs left their own tombstones in the seeded board's
    // chat — count the delta, don't assume a fresh board.
    const before = await tombstones.count();
    const row = messages.filter({ hasText: edited });
    await row.getByTitle('Delete message').click();
    await row.getByRole('button', { name: 'Delete?' }).click();
    await expect(tombstones).toHaveCount(before + 1);
    // The deleted message's text is gone from the chat.
    await expect(messages.filter({ hasText: edited })).toHaveCount(0);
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

  await test.step('the author edits her just-posted comment (no reload)', async () => {
    const row = drawer.locator('[data-comment-id]').filter({ hasText: body });
    await row.getByTitle('Edit comment').click();
    const editor = drawer.locator('[data-placeholder="Edit comment…"]');
    await editor.click();
    await editor.press('ControlOrMeta+a');
    await editor.type(edited);
    await row.getByRole('button', { name: 'Save', exact: true }).click();
    const editedRow = drawer.locator('[data-comment-id]').filter({ hasText: edited });
    await expect(editedRow).toBeVisible();
  });

  await test.step('delete leaves a tombstone', async () => {
    const comments = drawer.locator('[data-comment-id]');
    const tombstones = comments.filter({ hasText: 'You deleted this comment' });
    // Earlier runs left their own tombstones on the seeded card.
    const before = await tombstones.count();
    const row = comments.filter({ hasText: edited });
    await row.getByTitle('Delete comment').click();
    await row.getByRole('button', { name: 'Delete?' }).click();
    await expect(tombstones).toHaveCount(before + 1);
    // The deleted comment's text is gone from the thread.
    await expect(comments.filter({ hasText: edited })).toHaveCount(0);
  });
});
