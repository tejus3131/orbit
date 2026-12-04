// O1: the persistent outbox (card #144, ADR-0023) — the offline journey
// the card is named for: an edit made offline parks in a durable queue,
// SURVIVES a full page reload while still offline, replays visibly as
// pending on the reloaded board, and lands on the server exactly once
// when connectivity returns. A fresh context (no cache, no service
// worker) proves the writes are durable server-side, not optimistic.
//
// The journey runs on the SEEDED Roadmap board (its lists exist; a
// fresh board starts empty, and board/list creation is not this
// card's slice).
import { expect, test } from '@playwright/test';

import { card, column, gotoHydrated } from './support/board';
import { BOARDS, authFile } from './support/seed';

test.use({ storageState: authFile('owner') });

test('offline edits park, survive an offline reload, and drain exactly once on reconnect', async ({
  page,
  browser,
  context,
}) => {
  const run = Date.now().toString(36);
  const title = `E2E card ${run}`;
  const renamed = `${title} (offline)`;
  const offlineCard = `${title} (queued)`;
  const boardUrl = `/b/${BOARDS.roadmap}`;

  await test.step('open the seeded board and add a card online', async () => {
    // First load: the service worker installs (it controls the NEXT
    // navigation — no clients.claim by design, the page owns updates).
    await gotoHydrated(page, boardUrl);
    const todo = column(page, 'To do');
    await todo.getByRole('button', { name: '+ Add card' }).click();
    await todo.getByPlaceholder('Card title…').fill(title);
    await todo.getByRole('button', { name: 'Add', exact: true }).click();
    // The durable echo before going offline: the write must be on the
    // server, so the journey queues EDITS, not a create racing itself.
    await expect(card(page, title).getByText('Syncing')).toHaveCount(0);
    // The controlled reload: this document is the service worker's
    // first controlled page, so the offline navigation below has the
    // cached-shell fallback behind it, and the board cache is warm.
    await gotoHydrated(page, boardUrl);
    await expect(card(page, title)).toBeVisible();
  });

  await test.step('go offline: rename parks, quick-add queues', async () => {
    await context.setOffline(true);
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

  await test.step('reload while offline: the queue replays visibly', async () => {
    await gotoHydrated(page, boardUrl);
    const todo = column(page, 'To do');
    // The cached board paints first; the rehydrated queue re-applies
    // both edits optimistically — pending again, nothing sent yet.
    await expect(card(todo, renamed)).toBeVisible({ timeout: 10_000 });
    await expect(card(todo, renamed).getByText('Syncing')).toBeVisible();
    await expect(card(todo, offlineCard)).toBeVisible();
    await expect(card(todo, offlineCard).getByText('Syncing')).toBeVisible();
  });

  await test.step('reconnect: the drain lands both, exactly once', async () => {
    await context.setOffline(false);
    const todo = column(page, 'To do');
    // The pending badges clear when the writes are durable.
    await expect(card(todo, renamed).getByText('Syncing')).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(card(todo, offlineCard).getByText('Syncing')).toHaveCount(0);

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
    await expect(card(column(other, 'To do'), renamed)).toBeVisible();
    await expect(card(column(other, 'To do'), offlineCard)).toBeVisible();
    await expect(other.getByText(title, { exact: true })).toHaveCount(0);
    await fresh.close();
  });
});
