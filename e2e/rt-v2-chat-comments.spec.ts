// Card #290's journey: with rt_v2_board on (the #289 forcing mock —
// scoped to Mia, the signed-in member, on the :3100 server), the board
// chat, the card comments and the card timeline consume the board topic
// through the v2 hub — the transport's row outcomes, one socket — and
// the boardStream composite is NEVER invoked on the page: the chat
// panel, the drawer's two slices and the unread dot all take the flag
// arm, so a teammate's post/edit/delete arrive in-frame with zero
// boardStream requests counted for the whole journey (criterion 1).
//
// The teammate rides the flag-off v1 path (the mock answers Mia's
// distinct_id only) — her writes are plain UI ops, the triggers
// broadcast the rows, the hub folds them. Restoration: the assignment
// is undone; messages/comments are deleted by their author; the seed's
// names carry the run id, so reruns never collide.
import { expect, test, type Browser, type Page } from '@playwright/test';

import { card, gotoHydrated, liveBoard, scrollToCard } from './support/board';
import { authFile, BOARDS } from './support/seed';

test.use({ storageState: authFile('member') });
test.use({ viewport: { width: 1440, height: 900 } });

/** A second viewer's page in its own context (its own socket, its own
 *  flags evaluation). */
async function pageAs(browser: Browser, state: string): Promise<Page> {
  const context = await browser.newContext({
    storageState: state,
    serviceWorkers: 'block',
  });
  return context.newPage();
}

const boardPath = `/b/${BOARDS.roadmap}`;

test('chat, comments and timeline ride the board topic with zero boardStream reads', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(420_000);
  const run = `rt29-${testInfo.retry}${Date.now() % 100000}`;

  // ── the observer (Mia, flag on): arm the transport, count the wire ──
  // Criterion 1's probe: EVERY boardStream request on the flag-on page,
  // judged at the end — the composite the three surfaces used to share
  // must never open.
  const boardStreamRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('boardStream')) boardStreamRequests.push(request.url());
  });
  // The flag-on marker: the v2 transport's topic-version read.
  const topicVersionReads: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('realtime_topic_versions')) topicVersionReads.push(request.url());
  });
  const initialSnapshot = page.waitForResponse(
    (res) => /\/_server\/data\/getBoardSnapshot/.test(res.url()),
    { timeout: 30_000 },
  );
  await gotoHydrated(page, boardPath);
  await initialSnapshot;
  await expect(page.getByText('Seed card 1').first()).toBeVisible();
  await expect
    .poll(() => topicVersionReads.length, {
      timeout: 15_000,
      message: 'the v2 transport read the topic version (the flag-on marker)',
    })
    .toBeGreaterThanOrEqual(1);

  // ── the teammate (Olivia, flag off): the same board, the v1 path ────
  const olivia = await pageAs(browser, authFile('owner'));
  await gotoHydrated(olivia, boardPath);
  const drawer = olivia.getByRole('complementary');

  await test.step('a chat message counts as unread, then opening clears it', async () => {
    const body = `RT29 one ${run}`;
    await liveBoard(olivia).getByTitle('Board chat').click();
    const composer = olivia.locator(
      '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
    );
    await composer.click();
    await composer.type(body);
    await olivia.getByRole('button', { name: 'Send', exact: true }).click();

    // Mia's panel is shut: the hub's chat page wakes the unread dot —
    // the badge is the criterion's "unseen badge updates" half.
    const chatButton = liveBoard(page).getByTitle('Board chat');
    await expect(
      chatButton.locator('span').filter({ hasText: /[0-9]/ }),
      'the unseen badge counts the teammate message',
    ).toBeVisible({ timeout: 10_000 });

    // Opening the panel shows the message (the hub's page, not a
    // boardStream slice) and the badge clears — the criterion's other
    // half.
    await chatButton.click();
    await expect(page.locator('[data-msg-id]').filter({ hasText: body })).toBeVisible({
      timeout: 10_000,
    });
    await expect(chatButton.locator('span').filter({ hasText: /[0-9]/ })).toHaveCount(0);
  });

  await test.step('a second message, its edit and its delete arrive in-frame', async () => {
    const body = `RT29 two ${run}`;
    const edited = `${body} (edited)`;
    const composer = olivia.locator(
      '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
    );
    await composer.click();
    await composer.type(body);
    await olivia.getByRole('button', { name: 'Send', exact: true }).click();
    // Mia's panel is open: the row arrives through the hub's page.
    const row = page.locator('[data-msg-id]').filter({ hasText: body });
    await expect(row).toBeVisible({ timeout: 10_000 });

    await rowOf(olivia, body).getByTitle('Edit message').click();
    const editor = olivia.locator('[data-placeholder="Edit message…"]');
    await editor.click();
    await editor.press('ControlOrMeta+a');
    await editor.type(edited);
    await rowOf(olivia, body).getByRole('button', { name: 'Save', exact: true }).click();
    const editedRow = page.locator('[data-msg-id]').filter({ hasText: edited });
    await expect(editedRow).toBeVisible({ timeout: 10_000 });
    await expect(editedRow.getByText('(edited)', { exact: true })).toBeVisible();

    // The tombstone rides the id-only delete + the one trail read: the
    // body is gone, the deletion trail names the deleter. Earlier runs'
    // tombstones still line the page (the seed keeps them) — count, not
    // presence. The baseline is read BEFORE the delete is issued: after
    // the confirm click this run's tombstone may already be folded into
    // Mia's page (realtime beats the snapshot read — #313's flake: the
    // received count sat exactly one below expected for the whole 10 s),
    // and a polluted baseline makes +1 unreachable. Before the op fires,
    // no tombstone for this run can exist, so the baseline is stable.
    const tombsBefore = await page
      .locator('[data-msg-id]')
      .filter({ hasText: 'deleted this message' })
      .count();
    await rowOf(olivia, edited).getByTitle('Delete message').click();
    await rowOf(olivia, edited).getByRole('button', { name: 'Delete?' }).click();
    await expect(page.locator('[data-msg-id]').filter({ hasText: edited })).toHaveCount(0, {
      timeout: 10_000,
    });
    await expect(
      page.locator('[data-msg-id]').filter({ hasText: 'deleted this message' }),
    ).toHaveCount(tombsBefore + 1, { timeout: 10_000 });
  });

  await test.step('a comment arrives, edits and deletes in the drawer', async () => {
    const body = `RT29 comment ${run}`;
    const edited = `${body} (edited)`;
    // The drawer stacks on the same right side as the chat panel — close
    // it on both pages first (one panel, one owner). The open panel's
    // own backdrop is the close gesture (it sits above the header
    // toggle); clicking its left edge lands on the overlay.
    await page.locator('div.fixed.inset-0.z-40').click({ position: { x: 10, y: 300 } });
    await olivia.locator('div.fixed.inset-0.z-40').click({ position: { x: 10, y: 300 } });
    await scrollToCard(page, 'Seed card 1');
    await card(page, 'Seed card 1').click();
    const miaDrawer = page.getByRole('complementary');
    await expect(miaDrawer.getByText(/^💬 Chat · /)).toBeVisible();

    await card(olivia, 'Seed card 1').click();
    await expect(drawer.getByText(/^💬 Chat · /)).toBeVisible();
    const composer = drawer.locator(
      '[data-placeholder="Write a comment… markdown, @ to mention, # to cite a card"]',
    );
    await composer.click();
    await composer.type(body);
    await olivia.getByRole('button', { name: 'Send', exact: true }).click();

    // Mia's drawer is open on the same card: the hub's comment page
    // delivers the row — the criterion's comment half, in-frame.
    const commentRow = miaDrawer.locator('[data-comment-id]').filter({ hasText: body });
    await expect(commentRow).toBeVisible({ timeout: 10_000 });

    await commentRowOf(olivia, body).getByTitle('Edit comment').click();
    const commentEditor = olivia.locator('[data-placeholder="Edit comment…"]');
    await commentEditor.click();
    await commentEditor.press('ControlOrMeta+a');
    await commentEditor.type(edited);
    await commentRowOf(olivia, body).getByRole('button', { name: 'Save', exact: true }).click();
    const editedComment = miaDrawer.locator('[data-comment-id]').filter({ hasText: edited });
    await expect(editedComment).toBeVisible({ timeout: 10_000 });
    await expect(editedComment.getByText('(edited)', { exact: true })).toBeVisible();

    // Same count-not-presence rule as the chat tombstones: earlier runs'
    // trails still line the drawer. The baseline is read BEFORE the
    // delete is issued (the chat step's #313 rule): after the confirm
    // click this run's tombstone may already be folded in, and a
    // polluted baseline makes +1 unreachable.
    const commentTombsBefore = await miaDrawer
      .locator('[data-comment-id]')
      .filter({ hasText: 'deleted this comment' })
      .count();
    await commentRowOf(olivia, edited).getByTitle('Delete comment').click();
    await commentRowOf(olivia, edited).getByRole('button', { name: 'Delete?' }).click();
    await expect(miaDrawer.locator('[data-comment-id]').filter({ hasText: edited })).toHaveCount(
      0,
      {
        timeout: 10_000,
      },
    );
    await expect(
      miaDrawer.locator('[data-comment-id]').filter({ hasText: 'deleted this comment' }),
    ).toHaveCount(commentTombsBefore + 1, { timeout: 10_000 });
  });

  await test.step('the timeline shows the teammate change', async () => {
    const miaDrawer = page.getByRole('complementary');
    await miaDrawer.getByRole('button', { name: '⚙ Settings' }).click();

    // Olivia assigns Mia on the same card — an event row on the board
    // topic, the hub's buffer folds it into the open timeline.
    // Olivia assigns Mia on the same card — an event row on the board
    // topic, the hub's buffer folds it into the open timeline. A
    // previous run may have died before its restore: clear the seat
    // first, so this run's event is the fresh one.
    await drawer.getByRole('button', { name: '⚙ Settings' }).click();
    const unassign = drawer.getByTitle('Unassign Mia Member');
    if (await unassign.isVisible()) {
      await unassign.click();
      await expect(drawer.getByRole('button', { name: '+ Assign' })).toBeVisible();
    }
    await drawer.getByRole('button', { name: '+ Assign' }).click();
    await drawer.getByRole('button', { name: 'Mia Member' }).click();
    await expect(drawer.getByTitle('Unassign Mia Member')).toBeVisible();

    await expect(
      miaDrawer.locator('[data-timeline-row]').filter({ hasText: 'assigned' }).first(),
    ).toBeVisible({ timeout: 10_000 });

    // Restoration: the assignment is undone (the seed's rows stay as
    // the journeys after this one expect them).
    await drawer.getByTitle('Unassign Mia Member').click();
    await expect(drawer.getByRole('button', { name: '+ Assign' })).toBeVisible();
  });

  // Criterion 1's verdict, judged over the WHOLE journey: the composite
  // the three surfaces used to share never opened a single request.
  expect(boardStreamRequests, 'boardStream must never be invoked on a flag-on board page').toEqual(
    [],
  );
});

/** Olivia's own chat row (her v1 page renders it as soon as her echo
 *  lands). */
const rowOf = (scope: Page, text: string) =>
  scope.locator('[data-msg-id]').filter({ hasText: text });

const commentRowOf = (scope: Page, text: string) =>
  scope.locator('[data-comment-id]').filter({ hasText: text });
