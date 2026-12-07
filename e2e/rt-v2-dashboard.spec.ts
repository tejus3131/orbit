// Card #292's journey: with rt_v2_workspace on (forced deterministically —
// this project runs against its own flag-on server on :3102, whose
// POSTHOG_* env points at a mock /flags stand-in serving
// WORKSPACE_FLAG_VALUES; see playwright.config.ts), the dashboard folds
// live board changes from the viewer's workspace topic through the v2
// transport into the ONE durable boards stream — boardsStream (the v1
// SSE channel) is never invoked. An observer's dashboard watches an
// owner's writes arrive in-frame with ZERO full boards reads after its
// initial load settles: each step is asserted within a 10 s window, well
// under the engine's 20 s poll period, so no change could have arrived
// via a poll-and-refetch — the fold (and the transport's targeted RLS
// read for the id-only board notice) is the only propagation path. The
// verdict counts getBoardsSnapshot reads — with ONE designed exception
// per burst: a version change rotates the topic (A4, the poll is the
// truth), the rejoin re-arms the stream, and the engine's refreshOnJoin
// (#251) re-lands ONE full snapshot to close the missed-echo window. So
// each journey asserts: propagation in-frame within 10 s windows (far
// under the 20 s poll — no change waited on a cadence refetch), and at
// most one boards read in the measured window, which the rotation
// refresh owns. A board the viewer cannot see never appears is the
// fold's null-read removal rule (rt-dashboard's unit tests hold the
// verdict; staging an invisible board here would need a second
// workspace's private board to leak into the fixture).
// Restoration: the created board is retired in-journey; its name carries
// the run id, so reruns never collide (j6's precedent).
import { expect, test, type Browser, type Page } from '@playwright/test';

import { gotoHydrated, openWorkspace } from './support/board';
import { authFile } from './support/seed';

test.use({ storageState: authFile('admin') });
test.use({ viewport: { width: 1440, height: 900 } });

/** A page in its own context (its own socket, its own flags evaluation). */
async function pageAs(browser: Browser, state: string): Promise<Page> {
  const context = await browser.newContext({
    storageState: state,
    serviceWorkers: 'block',
  });
  return context.newPage();
}

/** The boards reads (the full re-reads the criterion counts). */
const BOARDS_READ = /\/_server\/data\/getBoardsSnapshot/;

/** Collect the observer's boards read URLs from `start` on. */
function boardsReads(page: Page): () => string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (request.resourceType() === 'websocket') return;
    if (BOARDS_READ.test(url)) seen.push(url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]!);
  });
  return () => seen;
}

/** The flag-on marker: the v2 transport's topic-version read — only the
 *  rt module issues it, and only when enabled; flag off never sees it. */
function topicVersionReads(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.url().includes('realtime_topic_versions')) count += 1;
  });
  return () => count;
}

/** Wait for the observer's NEXT boards read after `start` — one tick of
 *  the standing 20 s poll. The zero-read window opens right after it, so
 *  the standing cadence cannot fire inside the window. */
function waitForPollTick(page: Page): Promise<void> {
  return page
    .waitForResponse((res) => BOARDS_READ.test(res.url()), { timeout: 45_000 })
    .then(() => undefined);
}

/** Open the observer on the dashboard: hydrate, wait for the initial
 *  boards read, confirm the v2 transport armed, let the open burst
 *  settle (hydration's pulls land in the first ~2 s), then wait out one
 *  poll tick. The returned collector starts AFTER the tick: from here
 *  on, every boards read is propagation-caused and fails the run. */
async function openObserver(page: Page): Promise<() => string[]> {
  const marker = topicVersionReads(page);
  const initialRead = page.waitForResponse((res) => BOARDS_READ.test(res.url()), {
    timeout: 30_000,
  });
  await openWorkspace(page, 'Seed Alpha');
  await initialRead;
  await expect
    .poll(() => marker(), {
      timeout: 15_000,
      message: 'the v2 transport read the topic version (the flag-on marker)',
    })
    .toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(3_000);
  await waitForPollTick(page);
  return boardsReads(page);
}

test('boards: a create and a rename ride the topic with zero boards reads', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const run = `rtv2 ${Date.now() % 100000}`;
  const boardName = `rtv2 board ${run}`;
  const renamed = `${boardName} r`;
  // Adam (admin) observes the dashboard; Olivia (owner) writes.
  const reads = await openObserver(page);

  const olivia = await pageAs(browser, authFile('owner'));
  await openWorkspace(olivia, 'Seed Alpha');

  let boardHref: string | null = null;
  await test.step('create a board', async () => {
    await olivia.getByRole('button', { name: '+ New board' }).click({ timeout: 10_000 });
    await olivia.getByPlaceholder('Q4 launch, Bug triage…').fill(boardName, { timeout: 10_000 });
    await olivia.getByRole('button', { name: 'Create board' }).click({ timeout: 10_000 });
    // The observer's dashboard gains the card from the board notice's
    // targeted RLS read folded into the boards fork — no full read.
    const card = page.locator('a').filter({ has: page.getByText(boardName, { exact: true }) });
    await expect(card.first()).toBeVisible({ timeout: 10_000 });
    boardHref = await card.first().getAttribute('href', { timeout: 10_000 });
  });

  await test.step('rename the board', async () => {
    await gotoHydrated(olivia, boardHref!);
    // The board name is its rename control (BoardHeader): the button's
    // accessible name is the board's name, so target it by title.
    await olivia.locator('button[title="Rename board"]').click({ timeout: 10_000 });
    await olivia.locator('form input[name="name"]').fill(renamed, { timeout: 10_000 });
    await olivia.locator('form input[name="name"]').press('Enter', { timeout: 10_000 });
    // The observer's card repaints the new name from the folded row.
    // Exact text: the old name is a PREFIX of the renamed one.
    await expect(
      page.locator('a').filter({ has: page.getByText(renamed, { exact: true }) }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(boardName, { exact: true })).toHaveCount(0);
  });

  await page.waitForTimeout(1_500);
  const observed = reads();
  // ≤1: the version-rotation refresh's single re-land (see the header).
  expect(
    observed.length,
    `boards reads during propagation: ${observed.join(' | ')}`,
  ).toBeLessThanOrEqual(1);

  // Restoration: retire the board so reruns never collide (the board
  // settings drawer's retire — a fresh board has no open cards, so the
  // confirm path shows).
  await test.step('restore: retire the created board', async () => {
    await gotoHydrated(olivia, boardHref!);
    await olivia
      .getByTitle('Board settings — name, description, member access')
      .click({ timeout: 10_000 });
    const drawer = olivia.getByRole('complementary');
    await drawer.getByRole('button', { name: 'Retire this board…' }).click({ timeout: 10_000 });
    await drawer
      .getByRole('button', { name: 'Retire — nothing is deleted' })
      .click({ timeout: 10_000 });
    await expect(olivia).toHaveURL(/\/$/, { timeout: 15_000 });
  });
  await olivia.context().close();
});

test('boards: a retire removes the card in-frame with zero boards reads', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const run = `rtv2 ${Date.now() % 100000}`;
  const boardName = `rtv2 retire ${run}`;
  // Adam (admin) observes; Olivia creates on her own dashboard, then
  // retires it from the card's confirm — the fold's removal path.
  const reads = await openObserver(page);

  const olivia = await pageAs(browser, authFile('owner'));
  await openWorkspace(olivia, 'Seed Alpha');
  await olivia.getByRole('button', { name: '+ New board' }).click({ timeout: 10_000 });
  await olivia.getByPlaceholder('Q4 launch, Bug triage…').fill(boardName, { timeout: 10_000 });
  await olivia.getByRole('button', { name: 'Create board' }).click({ timeout: 10_000 });
  // The card lands on BOTH dashboards in-frame (create's propagation is
  // journey one's verdict; here it is the setup).
  const card = page.locator('a').filter({ has: page.getByText(boardName, { exact: true }) });
  await expect(card.first()).toBeVisible({ timeout: 10_000 });
  // Her window opens just after one of her own poll ticks, like the
  // observer's: otherwise the 20 s cadence can fire inside it and count
  // as a second read.
  await waitForPollTick(olivia);
  const oliviaReads = boardsReads(olivia);

  await test.step('retire the board from the dashboard card', async () => {
    const ownCard = olivia
      .locator('li')
      .filter({ has: olivia.getByText(boardName, { exact: true }) });
    await ownCard.hover({ timeout: 10_000 });
    await ownCard.locator('button[title="Retire board"]').click({ timeout: 10_000 });
    await ownCard.getByRole('button', { name: 'Retire?' }).click({ timeout: 10_000 });
    // The observer's card leaves the frame from the folded removal.
    await expect(page.getByText(boardName, { exact: true })).toHaveCount(0, { timeout: 10_000 });
    await expect(olivia.getByText(boardName, { exact: true })).toHaveCount(0, {
      timeout: 10_000,
    });
  });

  await page.waitForTimeout(1_500);
  const observed = reads();
  expect(
    observed.length,
    `boards reads during propagation: ${observed.join(' | ')}`,
  ).toBeLessThanOrEqual(1);
  const ownObserved = oliviaReads();
  expect(
    ownObserved.length,
    `boards reads on the author's side: ${ownObserved.join(' | ')}`,
  ).toBeLessThanOrEqual(1);
  await olivia.context().close();
});
