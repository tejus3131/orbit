// O1: the persistent outbox (card #144, ADR-0023): a write that cannot
// reach the server parks in a durable queue, SURVIVES a full page reload,
// replays visibly as pending, and lands exactly once when sending works
// again. A fresh context (no device cache, no optimistic state) proves
// the writes are durable server-side.
//
// Only the journey's own writes are cut off (the POSTs that carry its run
// id), so the page itself can still be reloaded: loading the app with no
// network at all depends on the service worker's shell, which is not this
// card's slice.
//
// The journey runs on the SEEDED Roadmap board (its lists exist; a
// fresh board starts empty, and board/list creation is not this
// card's slice).
import { expect, test, type Route } from '@playwright/test';

import { card, column, gotoHydrated, scrollToCard } from './support/board';
import { BOARDS, authFile } from './support/seed';

test.use({ storageState: authFile('owner') });

test('unsent edits park, survive a reload, and drain exactly once', async ({ page, browser }) => {
  const run = Date.now().toString(36);
  const title = `E2E card ${run}`;
  const renamed = `${title} (offline)`;
  const offlineCard = `${title} (queued)`;
  const boardUrl = `/b/${BOARDS.roadmap}`;

  await test.step('open the seeded board and add a card online', async () => {
    await gotoHydrated(page, boardUrl);
    const todo = column(page, 'To do');
    await todo.getByRole('button', { name: '+ Add card' }).click();
    await todo.getByPlaceholder('Card title…').fill(title);
    await todo.getByRole('button', { name: 'Add', exact: true }).click();
    // The durable echo before going offline: the write must be on the
    // server, so the journey queues EDITS, not a create racing itself.
    await expect(card(page, title).getByText('Syncing')).toHaveCount(0);
    // A fresh load: the quick-add composer is closed again. The added
    // card sits near the end of a 60-card column — windowed (#139), so
    // scroll it into the rendered range before asserting.
    await gotoHydrated(page, boardUrl);
    await scrollToCard(page, title);
    await expect(card(page, title)).toBeVisible();
  });

  // The journey's own writes fail the way a dropped connection fails them.
  const cut = async (route: Route) => {
    const request = route.request();
    if (request.method() === 'POST' && request.postData()?.includes(run)) {
      await route.abort('internetdisconnected');
    } else {
      await route.fallback();
    }
  };

  await test.step('cut off writes: rename parks, quick-add queues', async () => {
    await page.route('**/*', cut);
    const todo = column(page, 'To do');
    const drawer = page.getByRole('complementary');
    await card(page, title).click();
    await drawer.getByRole('button', { name: '⚙ Settings' }).click();
    const titleInput = drawer
      .getByText('Title', { exact: true })
      .locator('..')
      .getByRole('textbox');
    await titleInput.fill(renamed);
    await titleInput.press('Enter');
    // Applied locally, parked (no failure toast, still pending).
    await expect(card(page, renamed)).toBeVisible();
    await expect(card(page, renamed).getByText('Syncing')).toBeVisible();
    await drawer.getByRole('button', { name: '×' }).click();

    await todo.getByRole('button', { name: '+ Add card' }).click();
    await todo.getByPlaceholder('Card title…').fill(offlineCard);
    await todo.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(card(page, offlineCard)).toBeVisible();
    await expect(card(page, offlineCard).getByText('Syncing')).toBeVisible();
  });

  await test.step('reload: the queue replays visibly', async () => {
    await gotoHydrated(page, boardUrl);
    const todo = column(page, 'To do');
    // The rehydrated queue re-applies both edits optimistically —
    // pending again, nothing landed. Both sit at the column's end,
    // outside the initial window (#139).
    await scrollToCard(page, renamed);
    await expect(card(todo, renamed)).toBeVisible({ timeout: 10_000 });
    await expect(card(todo, renamed).getByText('Syncing')).toBeVisible();
    await expect(card(todo, offlineCard)).toBeVisible();
    await expect(card(todo, offlineCard).getByText('Syncing')).toBeVisible();
  });

  await test.step('writes work again: the drain lands both, exactly once', async () => {
    await page.unroute('**/*', cut);
    const todo = column(page, 'To do');
    // The pending badges clear when the writes are durable.
    await expect(card(todo, renamed).getByText('Syncing')).toHaveCount(0, {
      timeout: 25_000,
    });
    await expect(card(todo, offlineCard).getByText('Syncing')).toHaveCount(0, {
      timeout: 25_000,
    });

    // Durable, not just optimistic: a fresh context (no device cache,
    // no service worker, no optimistic state) renders the board from
    // the server — the renamed card and the created card are there,
    // with no duplicate (the re-sent create is idempotent, and the
    // fresh page's board has exactly one of each).
    const fresh = await browser.newContext({
      storageState: authFile('owner'),
      serviceWorkers: 'block',
    });
    const other = await fresh.newPage();
    await other.goto(boardUrl);
    // Both cards sit at the windowed column's end (#139) — scroll before
    // asserting; the window renders only the scrolled range.
    await scrollToCard(other, renamed);
    await scrollToCard(other, offlineCard);
    await expect(card(column(other, 'To do'), renamed)).toBeVisible();
    await expect(card(column(other, 'To do'), offlineCard)).toBeVisible();
    await expect(other.getByText(title, { exact: true })).toHaveCount(0);
    await fresh.close();
  });
});
