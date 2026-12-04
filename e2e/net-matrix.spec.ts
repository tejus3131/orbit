// The network-condition matrix (#151): how the core journeys behave
// when the network is bad — offline, slow 3G, a flaky hop, reconnect,
// and a session that died mid-use — which until now was checked by
// hand. Every journey drives the app's OWN signals (the connection
// banner, the sync status chip, pending badges, the failures tray)
// and never sleeps: each wait is an assertion on a state the app
// itself must reach.
//
// The matrix runs as its own Playwright project (chromium-network,
// `pnpm test:e2e:network` — E2E_NETWORK in playwright.config.ts): the
// throttled and fault-injected journeys are slower and
// condition-sensitive, so they gate sync/service-worker/cache PRs and
// the nightly run instead of growing every PR's e2e job
// (docs/runbooks/ci-cd.md).
//
// Each journey runs in a context it opens itself, so a condition
// (offline, throttling) can never leak into another journey. Writes
// carry a run id, and every fault injection matches that id — only
// the journey's own writes are ever touched.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { card, column, gotoHydrated, liveBoard } from './support/board';
import { signInWithMagicLink } from './support/auth';
import { expireSession, expiredStorageState, flakyWrites, slow3G } from './support/network';
import { authFile, BOARDS, ROLES } from './support/seed';

/** A fresh signed-in context — the journey owns its network condition. */
async function memberContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({ storageState: authFile('member'), serviceWorkers: 'block' });
}

/** Open the board with its quick-add ready; `title` is created and
 *  DURABLE first (the badge cleared) when `durable` is set — the
 *  #154 race makes editing a still-in-flight create unsafe. */
async function openBoard(page: Page, durable?: { title: string }): Promise<void> {
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  if (durable) {
    const todo = column(page, 'To do');
    await todo.getByRole('button', { name: '+ Add card' }).click();
    await todo.getByPlaceholder('Card title…').fill(durable.title);
    await todo.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(card(page, durable.title).getByText('Syncing')).toHaveCount(0);
  }
}

/** Rename a card through the drawer — the everyday write. */
async function renameCard(page: Page, from: string, to: string): Promise<void> {
  await card(page, from).click();
  const drawer = page.getByRole('complementary');
  await drawer.getByRole('button', { name: '⚙ Settings' }).click();
  const titleInput = drawer.getByText('Title', { exact: true }).locator('..').getByRole('textbox');
  await titleInput.fill(to);
  await titleInput.press('Enter');
  await drawer.getByRole('button', { name: '×' }).click();
  await expect(drawer).toBeHidden();
}

const banner = (page: Page) =>
  // The app-wide connection banner — a div; the sync chip's live region
  // is a span and says "will sync" without the reconnect half.
  page.locator('div[role="status"]').filter({ hasText: 'will sync when you reconnect' });
const failuresBadge = (page: Page) => page.getByLabel(/^Unsaved changes: \d+$/);
/** The failures tray's panel (the header badge opens it). The board's
 *  failure TOASTS say "Couldn't …" too, so every tray assertion is
 *  scoped to the panel the heading names — the tray's fixed top-right
 *  panel, not the toast stack (fixed bottom-right). */
const trayPanel = (page: Page) => page.locator('div.fixed.right-4.top-14');

// ── offline ────────────────────────────────────────────────────────────

test('offline: edits park visibly and nothing is called a failure', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const title = `E2E net ${run}`;
  const renamed = `${title} (offline)`;
  const queued = `${title} (queued)`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    // A durable card first: the offline rename edits an acked row, and
    // the offline quick-add parks behind nothing (#154's race).
    await openBoard(page, { title });

    await context.setOffline(true);
    // The browser's own offline verdict flips the banner at once — no
    // probe, no waiting for a socket to time out.
    await expect(banner(page)).toHaveText(/Offline — changes will sync when you reconnect/);

    // The rename parks: applied locally, honestly pending.
    await renameCard(page, title, renamed);
    await expect(card(page, renamed)).toBeVisible();
    await expect(card(page, renamed).getByText('Syncing')).toBeVisible();

    // The quick-add parks the same way — in In progress, away from the
    // banner's bottom-left corner (the passive banner overlays the
    // leftmost columns while it is up).
    const wip = column(page, 'In progress');
    await wip.getByRole('button', { name: '+ Add card' }).click();
    await wip.getByPlaceholder('Card title…').fill(queued);
    await wip.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(card(page, queued)).toBeVisible();
    await expect(card(page, queued).getByText('Syncing')).toBeVisible();

    // The board chip counts the parked work; the banner counts it too.
    await expect(page.getByText(/^Offline · 2 pending$/)).toBeVisible();
    await expect(banner(page)).toHaveText(/Offline — 2 changes will sync when you reconnect/);

    // Offline is a queue, not a failure: nothing entered the tray.
    await expect(failuresBadge(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

// ── reconnect ──────────────────────────────────────────────────────────

test('reconnect: the parked queue drains and lands exactly once', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const title = `E2E net ${run}`;
  const renamed = `${title} (reconnected)`;
  const queued = `${title} (queued)`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await openBoard(page, { title });
    await context.setOffline(true);
    await expect(banner(page)).toBeVisible();

    await renameCard(page, title, renamed);
    // In progress, away from the banner's bottom-left corner.
    const wip = column(page, 'In progress');
    await wip.getByRole('button', { name: '+ Add card' }).click();
    await wip.getByPlaceholder('Card title…').fill(queued);
    await wip.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText(/^Offline · 2 pending$/)).toBeVisible();

    // Back online: the drain kicks on the connectivity flip.
    await context.setOffline(false);

    // The pending badges clear when the writes are durable.
    await expect(card(page, renamed).getByText('Syncing')).toHaveCount(0, { timeout: 25_000 });
    await expect(card(page, queued).getByText('Syncing')).toHaveCount(0, { timeout: 25_000 });

    // The chip and banner stop talking about offline work.
    await expect(page.getByText(/^Offline · \d+ pending$/)).toHaveCount(0);
    await expect(banner(page)).toHaveCount(0);
    await expect(page.locator('span[title="Last synced with the server"]')).toBeVisible();

    // Durable, not just optimistic: a fresh context (no device cache,
    // no optimistic state) renders both writes from the server.
    const fresh = await memberContext(browser);
    const other = await fresh.newPage();
    await other.goto(`/b/${BOARDS.roadmap}`);
    await expect(card(column(other, 'To do'), renamed)).toBeVisible();
    await expect(card(column(other, 'In progress'), queued)).toBeVisible();
    await fresh.close();

    // The live path works again: a chat message lands with no badge.
    await liveBoard(page).getByTitle('Board chat').click();
    const composer = page.locator(
      '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
    );
    await composer.click();
    await composer.type(`${title} — back`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const row = page.locator('[data-msg-id]').filter({ hasText: `${title} — back` });
    await expect(row).toBeVisible();
    await expect(row.getByText('Syncing')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

// ── slow 3G ────────────────────────────────────────────────────────────

// UNSTABLE, not an app bug: under 400 ms-RTT throttling the
// dashboard → board → write chain (the 200-card board's document +
// snapshot round trips) blows past even a 5-minute test budget
// locally. It needs a budget/perf pass before it can gate — kept
// `test.fixme` rather than shipping a flake.
test.fixme('slow 3G: navigate, write and move still complete', async ({ browser }) => {
  test.setTimeout(300_000);
  const run = Date.now().toString(36);
  const title = `E2E net ${run}`;
  const renamed = `${title} (3g)`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await slow3G(page);

    // The dashboard loads and hydrates at train speed. The picker's
    // button (no current workspace yet) and the boards search (one
    // already current) are both valid landings — same dance as
    // openWorkspace, inlined because a second full load of `/` is
    // another slow-hop round trip this journey doesn't need.
    await page.goto('/', { timeout: 90_000 });
    await page.waitForFunction(
      () => (globalThis as { _$HY?: { done?: boolean } })._$HY?.done === true,
    );
    const pick = page.getByRole('button', { name: /^Seed Alpha .*Open/ });
    const boardsSearch = page.getByPlaceholder('Search boards…');
    await expect(pick.or(boardsSearch).first()).toBeVisible({ timeout: 30_000 });
    if (await pick.isVisible()) await pick.click();
    await expect(boardsSearch).toBeVisible({ timeout: 30_000 });

    // A client navigation into the board, then the everyday writes.
    await page.getByRole('link', { name: 'Private', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Private', exact: true })).toBeVisible({
      timeout: 60_000,
    });

    const todo = column(page, 'To do');
    await todo.getByRole('button', { name: '+ Add card' }).click();
    await todo.getByPlaceholder('Card title…').fill(title);
    await todo.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(card(page, title)).toBeVisible({ timeout: 30_000 });
    // The write is honestly in flight while the slow hop carries it,
    // and the badge clears when the ack makes it back.
    await expect(card(page, title).getByText('Syncing')).toBeVisible();
    await expect(card(page, title).getByText('Syncing')).toHaveCount(0, { timeout: 30_000 });

    await renameCard(page, title, renamed);
    await expect(card(page, renamed).getByText('Syncing')).toHaveCount(0, { timeout: 30_000 });

    const saved = page.waitForResponse((res) => /\/_server\/data\/moveCard/.test(res.url()), {
      timeout: 30_000,
    });
    await card(page, renamed).dragTo(column(page, 'In progress'));
    await expect(card(column(page, 'In progress'), renamed)).toBeVisible({ timeout: 30_000 });
    expect((await saved).ok()).toBe(true);

    // Nothing failed anywhere on the slow hop.
    await expect(failuresBadge(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

// ── flaky: intermittent transport failures and 5xx ────────────────────

test('flaky: a dropped then 503 create-card auto-retries and lands once', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const title = `E2E net ${run}`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await openBoard(page);
    // The hop eats the first two attempts: the connection resets, then
    // a 503 answers. create-card is idempotent (client_op dedup), so
    // the engine holds the op and re-sends instead of failing it.
    const flaky = await flakyWrites(page, run, ['reset', '503']);

    const todo = column(page, 'To do');
    await todo.getByRole('button', { name: '+ Add card' }).click();
    await todo.getByPlaceholder('Card title…').fill(title);
    await todo.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(card(page, title)).toBeVisible();
    // In flight while the faults are eaten, landed when they stop.
    await expect(card(page, title).getByText('Syncing')).toBeVisible();
    await expect(card(page, title).getByText('Syncing')).toHaveCount(0, { timeout: 30_000 });

    await flaky.clear();
    await expect(failuresBadge(page)).toHaveCount(0);

    // Exactly once: a fresh context sees one card, not a retry's
    // duplicate — the server's client_op dedup held under the replays.
    // The 200-card board's SSR needs a real budget, hence 25 s.
    const fresh = await memberContext(browser);
    const other = await fresh.newPage();
    await other.goto(`/b/${BOARDS.roadmap}`);
    await expect(other.getByText(title, { exact: true })).toHaveCount(1, { timeout: 25_000 });
    await fresh.close();
  } finally {
    await context.close();
  }
});

test('flaky: a 503 add-list fails honestly and Retry lands it', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const listName = `Review ${run}`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await openBoard(page);
    // create-list is NOT idempotent (no client_op dedup), so the
    // engine must not blind-replay it: the 503 fails the op into the
    // failures tray, where the user decides to retry.
    const flaky = await flakyWrites(page, run, ['503']);

    await page.getByRole('button', { name: '+ Add list' }).click();
    await page.getByPlaceholder('List name…').fill(listName);
    await page.getByRole('button', { name: 'Add list', exact: true }).click();

    // The failure is surfaced, not swallowed: the badge counts it…
    const badge = page.getByLabel('Unsaved changes: 1');
    await expect(badge).toBeVisible({ timeout: 15_000 });
    // …the tray says what didn't happen.
    await badge.click();
    await expect(trayPanel(page).getByText(/^Couldn’t/)).toBeVisible();

    // The fault window ends; the user's Retry lands the list.
    await flaky.clear();
    await trayPanel(page).getByRole('button', { name: 'Retry' }).click();
    await expect(column(page, listName)).toBeVisible({ timeout: 15_000 });
    await expect(trayPanel(page).getByText(/^Couldn’t/)).toHaveCount(0);
    await expect(failuresBadge(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

// ── session expired ────────────────────────────────────────────────────

// APP GAP (expected failure): with dead session cookies PRESENT, the
// board deep link renders an empty read-only board (View only chip,
// Reconnecting…) instead of bouncing to sign-in — the signed-out
// redirect only covers the no-cookie path (j1). A tab whose session
// expired is indistinguishable from a broken board to the user.
test.fail('session expired: a board deep link bounces to sign-in and back', async ({ browser }) => {
  const context = await browser.newContext({
    storageState: expiredStorageState('member'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();

  try {
    await page.goto(`/b/${BOARDS.roadmap}`);
    // SSR renders the 401 page (a mid-stream redirect would lie about
    // what shipped); the client boundary then signs the route out to
    // the sign-in page with the board as the return path.
    await page.waitForURL(/\/sign-in\?next=/, { timeout: 15_000 });
    await signInWithMagicLink(page, ROLES.member.email);

    // The ceremony returns to the board, signed in as Mia.
    await expect(page).toHaveURL(new RegExp(`/b/${BOARDS.roadmap}$`));
    await expect(page.getByRole('button', { name: ROLES.member.name })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Roadmap', exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

// APP GAP (expected failure): a write sent after the session dies is
// held as a RETRYABLE failure (the designed #145 backoff — a server
// error never fails an idempotent op) and stays "Syncing…" forever;
// it never reaches the failures tray, so nothing tells the user the
// change isn't saving. Needs the 401/expiry class to be terminal, not
// retried — a product decision this journey must not make for it.
test.fail(
  'session expired mid-use: a write fails honestly, never silently',
  async ({ browser }) => {
    const run = Date.now().toString(36);
    const title = `E2E net ${run}`;
    const context = await memberContext(browser);
    const page = await context.newPage();

    try {
      // The page opens with a live session and a durable card…
      await openBoard(page, { title });

      // …then the session dies underneath it (the tab-outlived-its-
      // session story: expired access token, dead refresh token).
      await expireSession(context);

      // The next write must not pretend to succeed.
      await renameCard(page, title, `${title} (expired)`);
      await expect(failuresBadge(page)).toBeVisible({ timeout: 15_000 });
      await failuresBadge(page).click();
      await expect(trayPanel(page).getByText(/^Couldn’t/)).toBeVisible();
    } finally {
      await context.close();
    }
  },
);
