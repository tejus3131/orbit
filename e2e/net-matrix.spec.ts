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
// the nightly run instead of growing quality's network-matrix job
// (docs/runbooks/ci-cd.md).
//
// Each journey runs in a context it opens itself, so a condition
// (offline, throttling) can never leak into another journey. Writes
// carry a run id, and every fault injection matches that id — only
// the journey's own writes are ever touched.
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { card, column, gotoHydrated, liveBoard, scrollToCard } from './support/board';
import { magicLinkFrom, messageIds, signInWithMagicLink } from './support/auth';
import {
  dropMidSend,
  expireSession,
  expiredStorageState,
  flakyWrites,
  removeSession,
  slow3G,
} from './support/network';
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
    // The seeded To do column is past the windowing threshold (#139):
    // the new card paints at the bottom and the window may not include
    // it yet, so `Syncing` count 0 would be a FALSE durability pass.
    // Scroll it into the window first, THEN wait for the chip to clear.
    await scrollToCard(page, durable.title);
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
  // is a span.
  page.locator('div[role="status"]').filter({ hasText: 'Offline — read only' });
const failuresBadge = (page: Page) => page.getByLabel(/^Unsaved changes: \d+$/);
/** The failures tray's panel (the header badge opens it). The board's
 *  failure TOASTS say "Couldn't …" too, so every tray assertion is
 *  scoped to the panel the heading names — the tray's fixed top-right
 *  panel, not the toast stack (fixed bottom-right). */
const trayPanel = (page: Page) => page.locator('div.fixed.right-4.top-14');

// ── offline ────────────────────────────────────────────────────────────

test('offline: the board is read only and nothing is called a failure', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const title = `E2E net ${run}`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await openBoard(page, { title });

    await context.setOffline(true);
    // The browser's own offline verdict flips the banner at once — no
    // probe, no waiting for a socket to time out.
    await expect(banner(page)).toHaveText(/Offline — read only until you reconnect/);
    await expect(card(page, title)).toBeVisible();
    await expect(page.getByRole('button', { name: '+ Add card' })).toHaveCount(0);
    await expect(failuresBadge(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

// ── reconnect ──────────────────────────────────────────────────────────

test('reconnect: a write the connection died under lands exactly once', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const title = `E2E net ${run}`;
  const queued = `${title} (queued)`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await openBoard(page, { title });
    await dropMidSend(context, queued);

    // In progress, away from the banner's bottom-left corner.
    const wip = column(page, 'In progress');
    await wip.getByRole('button', { name: '+ Add card' }).click();
    await wip.getByPlaceholder('Card title…').fill(queued);
    await wip.getByRole('button', { name: 'Add', exact: true }).click();

    // In progress is past the windowing threshold (#139): the window
    // must include the new card before the chip assertion runs.
    await scrollToCard(page, queued);
    // The change is kept, counted, and not called a failure.
    await expect(card(page, queued).getByText('Syncing')).toBeVisible();
    await expect(page.getByText(/^Offline · 1 pending$/)).toBeVisible();
    await expect(banner(page)).toHaveText(
      /Offline — read only · 1 change will send when you reconnect/,
    );
    await expect(failuresBadge(page)).toHaveCount(0);

    // Back online: the drain kicks on the connectivity flip.
    await context.setOffline(false);

    // The pending badge clears when the write is durable.
    await expect(card(page, queued).getByText('Syncing')).toHaveCount(0, { timeout: 25_000 });

    // The chip and banner stop talking about offline work.
    await expect(page.getByText(/^Offline · \d+ pending$/)).toHaveCount(0);
    await expect(banner(page)).toHaveCount(0);
    await expect(page.locator('span[title="Last synced with the server"]')).toBeVisible();

    // Durable, not just optimistic: a fresh context (no device cache,
    // no optimistic state) renders the write from the server. The fresh
    // load paints the window at the top — scroll to the card (#139).
    const fresh = await memberContext(browser);
    const other = await fresh.newPage();
    await other.goto(`/b/${BOARDS.roadmap}`);
    await scrollToCard(other, queued);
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

// The train-tunnel journey: DevTools' Slow 3G preset (400 ms RTT,
// 400 kbps each way) over dashboard → board → create → rename → move.
// Measured (card #159, M-series dev machine, production build + Node
// SSR): the full journey runs in ~25 s — the board leg enters by
// document load, see the click note below. The wall-clock budget sits
// at ~5× that measurement for runner headroom; anything slower is a
// real regression (a retry storm, a snapshot that stopped streaming)
// and fails with this assertion, not a test timeout. The budget only
// ever shrinks; a faster run lands the smaller number in the same PR.
test('slow 3G: navigate, write and move still complete', async ({ browser }, testInfo) => {
  test.setTimeout(300_000);
  // The budget the journey itself pins: journeyStart → done must fit.
  const SLOW_3G_BUDGET_MS = 120_000;
  const journeyStart = Date.now();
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

    // Into the board by document load, not the tile click. The #159
    // measurement tried the client navigation twice and both hung in
    // PLAYWRIGHT's click machinery — once in the actionability wait,
    // once with force:true in the dispatch itself — while every
    // document load, hydration and data round trip completed at this
    // throttle (the same artifact class the original fixme's
    // "UNSTABLE, not an app bug" note described). The dashboard→board
    // navigation the journey pins is still a full navigation over the
    // slow hop: the board document (200 cards, SSR'd) travels the same
    // 400 kbps pipe. gotoHydrated waits for the app's own hydration
    // signal, not a sleep.
    await page.goto(`/b/${BOARDS.roadmap}`, { timeout: 90_000 });
    await page.waitForFunction(
      () => (globalThis as { _$HY?: { done?: boolean } })._$HY?.done === true,
    );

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

    // The wall-clock budget: the whole dance (navigation, the three
    // writes, every ack) fits in the pin above. Checked at the end so
    // the journey fails honestly — with this line, not a timeout —
    // when a regression makes the slow hop drag. The measurement is
    // attached to the result so the number survives into the report.
    const elapsed = Date.now() - journeyStart;
    testInfo.attach('slow-3g-elapsed', {
      body: `${elapsed} ms (budget ${SLOW_3G_BUDGET_MS} ms)`,
      contentType: 'text/plain',
    });
    expect(elapsed).toBeLessThan(SLOW_3G_BUDGET_MS);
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
    // To do is past the windowing threshold (#139): bring the new card
    // into the window before asserting on it.
    await scrollToCard(page, title);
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
    await scrollToCard(other, title);
    await expect(other.getByText(title, { exact: true })).toHaveCount(1, { timeout: 25_000 });
    await fresh.close();
  } finally {
    await context.close();
  }
});

test('flaky: a 503 add-list auto-retries and lands once', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const listName = `Review ${run}`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await openBoard(page);
    // create-list dedupes on client_op (#257), so a 503 is held and
    // re-sent like a card create instead of failing into the tray.
    const flaky = await flakyWrites(page, run, ['503']);
    const saved = page.waitForResponse(
      (response) => response.url().includes('createList') && response.ok(),
      { timeout: 30_000 },
    );

    await page.getByRole('button', { name: '+ Add list' }).click();
    await page.getByPlaceholder('List name…').fill(listName);
    await page.getByRole('button', { name: 'Add list', exact: true }).click();
    await expect(column(page, listName)).toBeVisible();
    await saved;

    await flaky.clear();
    await expect(failuresBadge(page)).toHaveCount(0);

    // Exactly once on the server.
    const fresh = await memberContext(browser);
    const other = await fresh.newPage();
    await other.goto(`/b/${BOARDS.roadmap}`);
    await expect(column(other, listName)).toHaveCount(1, { timeout: 25_000 });
    await fresh.close();
  } finally {
    await context.close();
  }
});

// ── session expired ────────────────────────────────────────────────────

// Null from the local gate is a POSITIVE refusal only (#251), so dead
// session cookies bounce to sign-in the same way missing ones do —
// offline keeps reconnecting instead.
test('session expired: a board deep link bounces to sign-in and back', async ({ browser }) => {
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

// The expired-session write is terminal (#251): it reaches the
// failures tray with "Sign in first" instead of spinning on the
// backoff schedule as if the server were merely busy.
test('session expired mid-use: a write fails honestly, never silently', async ({ browser }) => {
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
});

// The devtools story (#251): every `sb-` cookie is DELETED mid-use — not
// expired, simply gone. The refused rename must not spin on a retry
// schedule and must not lose the change: it lands in the tray, honestly
// failed, telling the user to sign in, and its record waits. The tray's
// own Sign in action is the way out — a document load with THIS board
// as the return path, so the stale getMe cache cannot bounce it and
// the kept record is untouched in the durable queue; once the ceremony
// returns, the kept record re-sends and the new name is the saved one,
// under the same account.
test('session removed mid-use: the rename survives the sign-in round trip (#251)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const title = `E2E net ${run}`;
  const renamed = `${title} (signed back in)`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await openBoard(page, { title });

    // The cookie jar is emptied while the tab stays open.
    await removeSession(context);

    // The rename is refused — the session is gone — and the write is
    // honestly failed into the tray: told to sign in, never re-sent on
    // a schedule, the board not pretending it landed.
    await renameCard(page, title, renamed);
    await expect(failuresBadge(page)).toBeVisible({ timeout: 15_000 });
    await failuresBadge(page).click();
    await expect(trayPanel(page).getByText('Sign in first')).toBeVisible();

    // The refused write triggered the engine's refresh re-read — with
    // the session gone it must refuse, not answer "no access": the
    // board keeps its honest last-good view (the card, reverted to its
    // durable name) instead of flipping to the fake denial state.
    await expect(card(page, title)).toBeVisible();
    await expect(
      page.getByRole('heading', { name: "You don't have access to this board" }),
    ).toHaveCount(0);

    // The tray's Sign in action (#251): the way out of a session
    // refusal, straight from the panel that just explained it. The
    // document load answers to the auth-guard's sign-in carrying THIS
    // board — and the kept record waits untouched in the durable queue.
    await trayPanel(page).getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/sign-in\?next=/, { timeout: 15_000 });

    // The same account signs back in and lands on the SAME board, where
    // the kept record re-sent after the ceremony: the new name is the
    // saved one, the old one is gone, nothing still "saving" or failed.
    // THE SAME-TAB CONTRACT (#251): the returned board must show the
    // kept rename IN THIS TAB — visible the moment the board is back
    // (pending before the re-send is confirmed, landed after), never
    // waiting for a manual refresh. The visibility assertion is the
    // contract; the fresh-eye check below proves the server's state.
    await signInWithMagicLink(page, ROLES.member.email);
    await expect(page).toHaveURL(new RegExp(`/b/${BOARDS.roadmap}$`), { timeout: 30_000 });
    // The ceremony's return is a fresh document load: the window sits
    // at the top and the kept card is in To do (#139) — scroll to it
    // before the same-tab contract's visibility assertion.
    await scrollToCard(page, renamed);
    await expect(card(page, renamed)).toBeVisible({ timeout: 30_000 });
    await expect(card(page, renamed).getByText('Syncing')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText(title, { exact: true })).toHaveCount(0);
    await expect(failuresBadge(page)).toHaveCount(0);

    // The write truly landed on the server — a fresh signed-in eye
    // sees the new name, once.
    const fresh = await memberContext(browser);
    const other = await fresh.newPage();
    await other.goto(`/b/${BOARDS.roadmap}`);
    await scrollToCard(other, renamed);
    await expect(other.getByText(renamed, { exact: true })).toBeVisible({ timeout: 25_000 });
    await fresh.close();
  } finally {
    await context.close();
  }
});

// The maintainer's report (#251): the kept rename saves across the
// sign-in ceremony, but the returned board does not show it until a
// manual refresh. The cause is the missed-echo window: a write landing
// between a live connection's snapshot read and its realtime handshake
// is invisible to that connection — the echo fired before the channel
// was live — and the next durable word is the 20s poll.
//
// This journey pins the ceremony's hard part: the email link opens in a
// SECOND PAGE of the same browser profile (exactly what a person's mail
// app does), that page's board engine adopts the kept record from the
// shared queue, and its send is HELD until the original tab's return
// load is mid-connection — so the write lands after the connection's
// snapshot read, racing its realtime join. When the echo loses that
// race, pre-fix the next durable word is the 20s poll; the join refresh
// (#251) is the floor that converges the board either way, well inside
// this journey's bounds.
test('session removed: a kept record ACKed by another page shows on the returned board (#251)', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const title = `E2E held ${run}`;
  const renamed = `${title} (acked elsewhere)`;
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await openBoard(page, { title });
    await removeSession(context);
    await renameCard(page, title, renamed);
    await expect(failuresBadge(page)).toBeVisible({ timeout: 15_000 });
    const traySignIn = await trayOpenSignIn(page);
    await expect(traySignIn).toBeVisible();

    // The ceremony, split across two pages of one profile. The op send
    // carrying the kept rename is held until the return load is
    // mid-connection; releasing it then lands the write after the
    // connection's snapshot read — the missed-echo window where the
    // write is invisible to that connection's first value and only the
    // realtime echo (or a refresh) can bring it home.
    let releaseSend!: () => void;
    const released = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    await context.route('**/_server/data/**', async (route) => {
      if ((route.request().postData() ?? '').includes(renamed)) {
        await released;
        // Sent manually at release time: a route that falls back after a
        // long await poisons Playwright's handler chain (every later
        // fallback hangs), while fetch + fulfill is the supported shape
        // for deferred pass-through.
        const response = await route.fetch();
        await route.fulfill({ response });
        return;
      }
      return route.fallback();
    });

    await traySignIn.click();
    await page.waitForURL(/\/sign-in\?next=/, { timeout: 15_000 });
    const before = await messageIds(ROLES.member.email);
    await page.getByLabel('Email').fill(ROLES.member.email);
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(page.getByText('Check your inbox')).toBeVisible();
    let fresh: string | undefined;
    await expect
      .poll(
        async () => {
          fresh = [...(await messageIds(ROLES.member.email))].find((id) => !before.has(id));
          return fresh;
        },
        { message: `magic link email for ${ROLES.member.email}`, timeout: 15_000 },
      )
      .toBeTruthy();

    // The mail app's tab: it verifies the link and lands on the board,
    // where its engine adopts the kept record and dispatches the send —
    // which the route above holds.
    const mailTab = await context.newPage();
    await mailTab.goto(await magicLinkFrom(fresh!));
    await expect(mailTab).toHaveURL(new RegExp(`/b/${BOARDS.roadmap}$`), { timeout: 30_000 });

    // The original tab returns. Its document load's snapshot is read
    // while the send is still held (the write has not landed); releasing
    // it a beat after the board's own snapshot read responds lands the write
    // mid-connection — after the fixture's slow snapshot read, racing
    // the realtime join. Whichever way that race lands, the contract
    // below must hold without a reload: the returned board converges
    // through the echo or the join refresh, never the 20s poll.
    const seenLive = page.waitForResponse((response) =>
      response.url().includes('/_server/data/getBoardSnapshot'),
    );
    const release = seenLive
      .then(() => new Promise<void>((resolve) => setTimeout(resolve, 150)))
      .then(() => releaseSend());
    await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
    await release;

    // THE SAME-TAB CONTRACT: the returned board shows the kept change
    // in THIS tab, without a reload — not at the 20s poll. The sync
    // chip stays honest: nothing pending, nothing failed. The return
    // is a fresh document load, so the window starts at the top (#139)
    // — walk it down to the kept card first.
    await scrollToCard(page, renamed);
    await expect(card(page, renamed)).toBeVisible({ timeout: 8_000 });
    await expect(card(page, renamed).getByText('Syncing')).toHaveCount(0);
    await expect(page.getByText(title, { exact: true })).toHaveCount(0);
    await expect(failuresBadge(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

/** The tray's honest sign-in affordance: the panel heading explains the
 *  refusal and offers the way out. Opens the tray first, since the
 *  journey's assertions read it before clicking. */
async function trayOpenSignIn(page: Page): Promise<Locator> {
  await failuresBadge(page).click();
  await expect(trayPanel(page).getByText('Sign in first')).toBeVisible();
  return trayPanel(page).getByRole('button', { name: 'Sign in' });
}

// The maintainer's dashboard symptom (#251): a dead session must never
// render the zero-workspace state — "create workspace" over a session
// that simply died. The workspace read used to answer [] for the
// anonymous caller; it refuses positively now, and the client's auth
// redirects are document loads. This journey drives the IN-APP
// navigation, where no server guard ever runs: the stale getMe cache
// keeps the signed-in shell alive, and the read's refusal is the only
// honest voice left.
test('session removed: an in-app trip to the dashboard ends at sign-in, never the empty state (#251)', async ({
  browser,
}) => {
  const context = await memberContext(browser);
  const page = await context.newPage();

  try {
    await openBoard(page);

    // The cookie jar is emptied while the tab stays open.
    await removeSession(context);

    // The nav logo is an in-app navigation (no document load, no
    // auth-guard 302): the dashboard's reads must refuse the dead
    // session and leave for sign-in — the zero-workspace card can
    // never paint. (The href carries no `next`: the return path IS
    // the root, which signInHref leaves bare by design.)
    await page.locator('nav a[href="/"]').click();
    await page.waitForURL(/\/sign-in/, { timeout: 15_000 });

    // The ceremony returns to the dashboard (the root is the magic
    // link's default landing), and the honest state is back. A fresh
    // sign-in has no current workspace, so the dashboard shows the
    // PICKER — the real workspaces listed under "Your workspaces",
    // with its trailing create card as the healthy affordance. The
    // FAKE was the zero-workspace CTA ALONE (the empty read replaced
    // the whole dashboard), so the section heading and the real
    // workspace buttons are the honest signals.
    await signInWithMagicLink(page, ROLES.member.email);
    await expect(page).toHaveURL(/\/$/, { timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Your workspaces' })).toBeVisible({
      timeout: 25_000,
    });
    // Pick the workspace and the boards are back too. (Scoped to the
    // picker's section: the nav switcher also carries the workspace
    // name on its trigger.)
    const picker = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Your workspaces' }) });
    await picker.getByRole('button', { name: /Seed Alpha/ }).click();
    await expect(page.getByRole('link', { name: 'Roadmap' })).toBeVisible({ timeout: 25_000 });
  } finally {
    await context.close();
  }
});
