// The canonical test at the card level (docs/architecture/ui-data.md, card
// #134 closeout): a ONE-ROW change — a card title rename — updates every
// surface naming the card in one frame, with ZERO network calls on the
// observing page. The surfaces:
//   - the card face on the board (reads the store via cardById),
//   - the open card drawer (its header label reads the live store),
//   - a backlink chip in board chat — a message citing the card renders
//     "Board › Card title" from the board view's card slice, which the
//     fold re-derives the instant the op lands.
// The shape is J6's with two observers: the board panel and the card
// drawer are mutually exclusive (one panel, one owner), so Mia's FIRST
// page holds the drawer open on the card and her SECOND page holds the
// chat panel open on a message citing it. Both observers carry request
// counters (page.on('request')) that open after their pages' own loads
// have settled, and both assert ZERO requests in the window: the rename's
// POST happens on the actor's page (Olivia, in the drawer's title
// editor), so a single observer fetch is a propagation refetch — the
// repaint must ride the store, not a re-read.
//
// Like J6 and r126, this journey measures fetches on a shared realtime
// fabric, so it runs in its own Playwright project
// (`chromium-canonical-cards`) strictly after every other journey — a
// concurrently running journey's writes legitimately resync open observers,
// and those fetches would read as propagation refetches that are not
// (playwright.config.ts).
import { expect, test, type Browser, type Page } from './support/test';

import { card, gotoHydrated, liveBoard } from './support/board';
import { holdFor, muteBackgroundPolls, waitForQuiet } from './support/quiet';
import { authFile, BOARDS } from './support/seed';

test.use({ storageState: authFile('member') });
// The board's columns scroll inside the page; at the default 1280x720 the
// seeded Roadmap's Backlog cards sit below the fold and a click cannot
// reach them (the J8 board viewport is the journeys' working size).
test.use({ viewport: { width: 1440, height: 900 } });

const CARD_TITLE = 'Seed card 20';
/** The seeded Roadmap card ids are 8005-00000000 1 NNN (board 1's 200 cards
 *  are the workspace's first inserted — the card number equals the seed
 *  index). The drawer deep link (?card=) opens it without a fold-dependent
 *  click. */
const CARD_ID = '5eed0000-0000-4000-8005-000000001020';

type Seen = { method: string; url: string; at: number };

/** Every non-websocket request the page makes once installed: server
 *  functions and direct Supabase REST/auth/storage reads. Realtime
 *  websockets are transport, not refetches, and are excluded. Each
 *  entry carries its arrival time: the propagation window is judged
 *  from the rename's send onward (a request can only be propagation
 *  if the rename can have caused it); the observers' own load and
 *  read-state flushes land before that and are load-time activity,
 *  which the settles below must still finish first. */
function collectRequests(page: Page): () => Seen[] {
  const seen: Seen[] = [];
  const onRequest = (request: {
    url: () => string;
    method: () => string;
    resourceType: () => string;
  }) => {
    if (request.resourceType() === 'websocket') return;
    const url = request.url();
    // Not a read: the word that this page is in front (src/lib/in-front.ts).
    if (url.includes('set_in_front')) return;
    if (url.includes('/_server/') || url.includes(':54321')) {
      seen.push({
        method: request.method(),
        url: url.replace(/^https?:\/\/[^/]+/, '').split('?')[0],
        at: Date.now(),
      });
    }
  };
  page.on('request', onRequest);
  return () => {
    page.off('request', onRequest);
    return seen;
  };
}

/** Restore the seeded title through the same UI, in a fresh context, so a
 *  CI retry (retries: 1) starts from the seed — the standalone restore test
 *  below runs only after the whole file, never between attempt and retry.
 *  A fresh load makes the guard pass only when the database holds the seed
 *  title. */
async function restoreCardTitle(browser: Browser): Promise<void> {
  const restoreCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const restore = await restoreCtx.newPage();
  try {
    await gotoHydrated(restore, `/b/${BOARDS.roadmap}?card=${CARD_ID}`);
    const drawer = restore.getByRole('complementary');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('tab', { name: 'Details' }).click();
    const title = drawer.getByRole('textbox').first();
    await expect(title).toHaveValue(/./);
    // Idempotent: a second restore after an already-clean seed must not
    // wait for a POST the edit never sends (the drawer's saveTitle is a
    // no-op when the value already matches).
    if ((await title.inputValue()) !== CARD_TITLE) {
      const post = restore.waitForResponse(
        (r) => r.url().includes('/_server/') && r.request().method() === 'POST',
      );
      await title.fill(CARD_TITLE);
      await title.press('Enter');
      await post;
    }
    await expect(card(restore, CARD_TITLE)).toBeVisible();
    await gotoHydrated(restore, `/b/${BOARDS.roadmap}`);
    await expect(card(restore, CARD_TITLE)).toBeVisible();
  } finally {
    await restoreCtx.close();
  }
}

test('a card rename reaches the face, the drawer and the citation chip in one frame, with zero network calls', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const run = Date.now().toString(36);
  // Not a Seed-prefixed title: the assertions tell "old title gone" apart
  // from the new one by exact text.
  const renamed = `canonical-card-${run}`;

  // ── the observer's setup (writes BEFORE the measure window) ──────────
  await muteBackgroundPolls(page);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);

  // A board-chat message citing the card: a backlink chip naming it. The
  // body carries the bare org-wide number; the renderer's citation pass
  // turns it into a chip that reads "Roadmap › Seed card 20".
  await liveBoard(page).getByTitle('Board chat').click();
  const composer = page.locator('[data-placeholder^="Message "]');
  await composer.click();
  // The run id keeps repeated journeys' rows apart — the seeded board's
  // chat accumulates every run's message (J4's tombstone rule).
  await composer.type(`Canonical cite ${run} #20`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const message = page.locator('[data-msg-id]').filter({ hasText: `Canonical cite ${run}` });
  await expect(message).toBeVisible();
  const chip = message.locator('.orb-card-ref');
  await expect(chip).toHaveText('Roadmap › Seed card 20');
  const messageId = await message.getAttribute('data-msg-id');
  expect(messageId, 'the posted message carries its id').toBeTruthy();
  // Close the panel: it is a full-screen overlay (nothing underneath is
  // clickable while it is open).
  await page.getByTitle('Close', { exact: true }).click();
  await expect(page.locator('[data-msg-id]')).toHaveCount(0, { timeout: 10_000 });

  // The drawer: the rename's second surface. Its header label reads the
  // live store. (The board panel and the card drawer are mutually
  // exclusive — `switchPanel` closes one when the other opens, one panel
  // one owner — so the third surface, the citation chip, is held by a
  // SECOND observer page below.)
  await card(page, CARD_TITLE).click();
  const drawer = page.getByRole('complementary');
  await expect(drawer).toBeVisible();
  const headerTitle = drawer.getByRole('textbox', { name: 'Title' });
  await expect(headerTitle).toHaveValue(CARD_TITLE);
  await waitForQuiet(page);

  // Observer 2: a second page of the SAME member, holding the chat panel
  // open on the citing message (via the board's own chat deep link). Its
  // own page loads (the chat fetch) must land BEFORE the window so nothing
  // is excused by load-time activity.
  const chatPage = await page.context().newPage();
  await muteBackgroundPolls(chatPage);
  let chatSeen: () => Seen[] = () => [];
  try {
    await gotoHydrated(chatPage, `/b/${BOARDS.roadmap}?chat=${messageId}`);
    const chatMessage = chatPage
      .locator('[data-msg-id]')
      .filter({ hasText: `Canonical cite ${run}` });
    const chatChip = chatMessage.locator('.orb-card-ref');
    await expect(chatMessage).toBeVisible();
    await expect(chatChip).toHaveText('Roadmap › Seed card 20');
    await waitForQuiet(chatPage);

    // ── the zero-network window on BOTH observers: everything their pages
    // fetch from here until every surface has moved (plus a settle) is a
    // propagation refetch. The rename's own POST happens on the actor's
    // page, so each observer's count is exactly ZERO.
    const seen = collectRequests(page);
    chatSeen = collectRequests(chatPage);

    let failed = false;
    const actorCtx = await browser.newContext({
      storageState: authFile('owner'),
      serviceWorkers: 'block',
    });
    const olivia = await actorCtx.newPage();
    try {
      await gotoHydrated(olivia, `/b/${BOARDS.roadmap}?card=${CARD_ID}`);
      const actorDrawer = olivia.getByRole('complementary');
      await expect(actorDrawer).toBeVisible();
      await actorDrawer.getByRole('tab', { name: 'Details' }).click();
      const actorTitle = actorDrawer.getByRole('textbox').first();
      await expect(actorTitle).toHaveValue(CARD_TITLE);
      // The propagation window starts at the rename's send: a request
      // can only be propagation if the rename can have caused it. The
      // observers' own load and chat-seen flushes land before this
      // (CI's slower backfill can stretch them past the counter
      // install, but never past the cause).
      const renameStart = Date.now();
      const renamePost = olivia.waitForResponse(
        (r) => r.url().includes('/_server/') && r.request().method() === 'POST',
      );
      await actorTitle.fill(renamed);
      await actorTitle.press('Enter');
      await renamePost;
      await expect(actorDrawer.getByRole('textbox', { name: 'Title' })).toHaveValue(renamed);

      // Every observer surface moved in place — no reload, no navigation:
      // the face behind the drawer, the open drawer's header label
      // (observer 1), the chat's citation chip and the face behind the
      // chat overlay (observer 2) all read the NEW title, and the old
      // title is gone from all of them.
      await expect(card(page, renamed)).toBeVisible();
      await expect(card(page, CARD_TITLE)).toHaveCount(0);
      await expect(headerTitle).toHaveValue(renamed);
      await expect(card(chatPage, renamed)).toBeVisible();
      await expect(card(chatPage, CARD_TITLE)).toHaveCount(0);
      await expect(chatChip).toHaveText(`Roadmap › ${renamed}`);
      expect(page.url()).toContain(`/b/${BOARDS.roadmap}`);
      // Let any late fetch land inside the window before judging.
      await holdFor(page, 2_000);

      // THE CRITERION: zero network calls on EITHER observing page from
      // the rename's send onward. The repaint rode the entity store (the
      // fold's one write), not a re-read: the face and drawer resolve the
      // row by id, the chip's markdown context re-derives from the board
      // view's slice the fold refreshed. A single request here is a
      // surface reading a copy. (Pre-rename entries — the observers' own
      // load-time fetches and the chat observer's debounced seen-stamp
      // flush, which CI's slower backfill can stretch past the counter
      // install — cannot be propagation and are load-time activity.)
      for (const [who, seenOn] of [
        ['the drawer observer', seen],
        ['the chat observer', chatSeen],
      ] as const) {
        const requests = seenOn().filter((r) => r.at >= renameStart);
        expect(
          requests,
          `network calls on ${who} during propagation: ${requests
            .map((r) => `${r.method} ${r.url}`)
            .join(' | ')}`,
        ).toEqual([]);
      }
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      await actorCtx.close().catch(() => {});
      // A CI retry (retries: 1) must start from the seed, not from this
      // attempt's rename. The restore error is swallowed so it cannot
      // masquerade as a propagation failure; the restore test below still
      // fails independently if the seed is stuck.
      if (failed) await restoreCardTitle(browser).catch(() => {});
    }

    // Leave the seed as the other journeys found it.
    await restoreCardTitle(browser);
  } finally {
    await chatPage.close().catch(() => {});
  }
});

test('the card-rename journey restores the seed title', async ({ browser }) => {
  await restoreCardTitle(browser);
});
