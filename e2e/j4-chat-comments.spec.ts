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
//
// #230 reopened: the editor and the armed delete opened on a
// just-posted row must SURVIVE the id swap itself. The open state is
// keyed by client_op (stable across the swap) and a row a surface is
// interacting with swaps identity IN PLACE — its DOM, the typed draft
// and the focus included, is never torn down mid-edit. The swap-journey
// tests below pin that deterministically: the post's server call is
// HELD, which widens the provisional window to whatever the test needs.
import { expect, test, type Locator, type Page, type Route } from './support/test';

import { card, gotoHydrated, liveBoard } from './support/board';
import { authFile, BOARDS, USERS } from './support/seed';
import { sayYes } from './support/confirm';

/**
 * Hold the server-function POST whose args carry `marker` — a
 * just-posted chat body, JSON-encoded — until release(). While held the
 * create gets no ACK and no echo, so its row stays provisional and the
 * test can open the editor on it before the swap can land.
 *
 * The marker is matched as a complete JSON string (`"<body>"`) so the
 * same body inside a later EDIT's args (`"<body> (kept)"`) is never
 * held. One live hold at a time: release() unroutes the pattern.
 */
const holdPost = async (page: Page, marker: string) => {
  const pattern = '**/_server/**';
  const held: Route[] = [];
  await page.route(pattern, (route) => {
    const data = route.request().postData() ?? '';
    if (data.includes(`"${marker}"`)) {
      held.push(route);
      return;
    }
    void route.continue();
  });
  return {
    /** Let the held create land: the ACK resolves and the echo swaps
     * the provisional row to its durable id. The held routes are
     * continued BEFORE unrouting — unroute auto-continues routes left
     * pending by the removed handler, and continuing them again throws
     * "Route is already handled". */
    release: async () => {
      for (const route of held) await route.continue();
      await page.unroute(pattern);
    },
  };
};

/** The row an editor is open on. The message body is NOT rendered while
 *  the editor is open (the row swaps the bubble for the form), so the
 *  row cannot be located by its text in that state — the editor's
 *  placeholder inside the row is the stable handle. */
const editingRow = (scope: Page | Locator, attr: 'data-msg-id' | 'data-comment-id') =>
  scope.locator(`li[${attr}]:has([data-placeholder^="Edit "])`);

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
    await sayYes(page, 'Delete message');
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
  await drawer.getByRole('tab', { name: /Comments/ }).click();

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
    // Esc answers the question only: the card under it stays open.
    await row.getByTitle('Delete comment').click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Delete this comment?' })).toHaveCount(0);
    await expect(row).toBeVisible();

    await row.getByTitle('Delete comment').click();
    await sayYes(page, 'Delete comment');
    await expect(tombstones).toHaveCount(before + 1);
    // The deleted comment's text is gone from the thread.
    await expect(comments.filter({ hasText: edited })).toHaveCount(0);
  });
});

test('board chat: an editor opened mid-window survives the id swap (unguarded)', async ({
  page,
}) => {
  const run = Date.now().toString(36);
  const body = `J4 swap-a ${run}`;
  const typed = `${body} (kept)`;

  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await liveBoard(page).getByTitle('Board chat').click();

  await test.step('open the editor on the provisional row, then let the swap land', async () => {
    const hold = await holdPost(page, body);
    const composer = page.locator(
      '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
    );
    await composer.click();
    await composer.type(body);
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    const row = page.locator('[data-msg-id]').filter({ hasText: body });
    await expect(row).toBeVisible();
    const provisionalId = (await row.getAttribute('data-msg-id')) ?? '';
    expect(provisionalId).toBeTruthy(); // the client temp id, pre-swap

    await row.getByTitle('Edit message').click();
    const editor = page.locator('[data-placeholder="Edit message…"]');
    await editor.click();
    await editor.press('ControlOrMeta+a');
    await editor.type(typed);

    // Release the create: its echo lands while the editor is open, and
    // the row swaps to its durable id mid-edit. Nothing guards the row
    // (an open editor is not an op), so this is the merge's replace
    // path — the one that tore the editor's DOM down before the fix.
    await hold.release();
    await expect(editingRow(page, 'data-msg-id')).not.toHaveAttribute('data-msg-id', provisionalId);
  });

  await test.step('the editor kept its draft and focus; Save edits the durable row', async () => {
    const editor = page.locator('[data-placeholder="Edit message…"]');
    await expect(editor).toBeVisible();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText(typed, { useInnerText: true });
    await editingRow(page, 'data-msg-id')
      .getByRole('button', { name: 'Save', exact: true })
      .click();
    const editedRow = page.locator('[data-msg-id]').filter({ hasText: typed });
    await expect(editedRow).toBeVisible();
    await expect(editedRow.getByText('(edited)')).toBeVisible();
  });
});

test('board chat: an editor reopened mid-edit survives the guarded swap', async ({ page }) => {
  const run = Date.now().toString(36);
  const body = `J4 swap-b ${run}`;
  const firstEdit = `${body} v1`;
  const secondEdit = `${firstEdit} v2`;

  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await liveBoard(page).getByTitle('Board chat').click();

  await test.step('save an edit inside the window, then reopen the editor', async () => {
    const hold = await holdPost(page, body);
    const composer = page.locator(
      '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
    );
    await composer.click();
    await composer.type(body);
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    const row = page.locator('[data-msg-id]').filter({ hasText: body });
    await expect(row).toBeVisible();
    const provisionalId = (await row.getAttribute('data-msg-id')) ?? '';
    expect(provisionalId).toBeTruthy();

    // Edit 1 lands inside the provisional window: its op parks behind
    // the still-unacked create, so the row is GUARDED by it — the
    // merge's in-place path when the swap arrives.
    await row.getByTitle('Edit message').click();
    const editor = page.locator('[data-placeholder="Edit message…"]');
    await editor.click();
    await editor.press('ControlOrMeta+a');
    await editor.type(firstEdit);
    await row.getByRole('button', { name: 'Save', exact: true }).click();
    const firstRow = page.locator('[data-msg-id]').filter({ hasText: firstEdit });
    await expect(firstRow).toBeVisible();

    // Reopen: the editor now shares the row with the in-flight edit —
    // the exact frame where the swap rewrites row.id in place.
    await firstRow.getByTitle('Edit message').click();
    await editor.click();
    await editor.press('ControlOrMeta+a');
    await editor.type(secondEdit);

    await hold.release();
    await expect(editingRow(page, 'data-msg-id')).not.toHaveAttribute('data-msg-id', provisionalId);
  });

  await test.step('the editor survived the in-place swap; Save persists', async () => {
    const editor = page.locator('[data-placeholder="Edit message…"]');
    await expect(editor).toBeVisible();
    await expect(editor).toBeFocused();
    await editingRow(page, 'data-msg-id')
      .getByRole('button', { name: 'Save', exact: true })
      .click();
    const editedRow = page.locator('[data-msg-id]').filter({ hasText: secondEdit });
    await expect(editedRow).toBeVisible();
    await expect(editedRow.getByText('(edited)')).toBeVisible();
  });
});

test('card comments: an editor and an armed delete survive the id swap', async ({ page }) => {
  const run = Date.now().toString(36);
  const body = `J4 cswap ${run}`;
  const typed = `${body} (kept)`;
  const second = `J4 cswap2 ${run}`;

  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await card(page, 'Seed card 1').click();
  const drawer = page.getByRole('complementary');
  await drawer.getByRole('tab', { name: /Comments/ }).click();

  await test.step('a comment editor opened mid-window survives the swap', async () => {
    const hold = await holdPost(page, body);
    const composer = drawer.locator(
      '[data-placeholder="Write a comment… markdown, @ to mention, # to cite a card"]',
    );
    await composer.click();
    await composer.type(body);
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    const row = drawer.locator('[data-comment-id]').filter({ hasText: body });
    await expect(row).toBeVisible();
    const provisionalId = (await row.getAttribute('data-comment-id')) ?? '';
    expect(provisionalId).toBeTruthy();

    await row.getByTitle('Edit comment').click();
    const editor = drawer.locator('[data-placeholder="Edit comment…"]');
    await editor.click();
    await editor.press('ControlOrMeta+a');
    await editor.type(typed);

    await hold.release();
    await expect(editingRow(drawer, 'data-comment-id')).not.toHaveAttribute(
      'data-comment-id',
      provisionalId,
    );
    await expect(editor).toBeVisible();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText(typed, { useInnerText: true });
    await editingRow(drawer, 'data-comment-id')
      .getByRole('button', { name: 'Save', exact: true })
      .click();
    await expect(drawer.locator('[data-comment-id]').filter({ hasText: typed })).toBeVisible();
  });

  await test.step('a delete armed on the provisional row still fires after the swap', async () => {
    const hold = await holdPost(page, second);
    const composer = drawer.locator(
      '[data-placeholder="Write a comment… markdown, @ to mention, # to cite a card"]',
    );
    await composer.click();
    await composer.type(second);
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    const row = drawer.locator('[data-comment-id]').filter({ hasText: second });
    await expect(row).toBeVisible();
    const provisionalId = (await row.getAttribute('data-comment-id')) ?? '';
    expect(provisionalId).toBeTruthy();

    // Asked while the row is still provisional.
    await row.getByTitle('Delete comment').click();
    const asked = page.getByRole('dialog', { name: 'Delete this comment?' });
    await expect(asked).toBeVisible();

    // The swap lands with the question open: it stays open, and the yes
    // deletes the durable row (found again by client_op, not the old id).
    await hold.release();
    await expect(row).not.toHaveAttribute('data-comment-id', provisionalId);
    const durableId = (await row.getAttribute('data-comment-id')) ?? '';
    await expect(asked).toBeVisible();
    await sayYes(page, 'Delete comment');

    // Row-scoped, not a global tombstone count: repeats of this test
    // share the seeded card, so a count would drift with their
    // deletes. This row tombstones and its body is gone.
    const deleted = drawer.locator(`li[data-comment-id="${durableId}"]`);
    await expect(deleted.filter({ hasText: 'You deleted this comment' })).toBeVisible();
    await expect(deleted.filter({ hasText: second })).toHaveCount(0);
  });
});
