// Card #289's journey: with rt_v2_board on (forced deterministically —
// the webServer's POSTHOG_* env points at the mock /flags stand-in,
// e2e/support/mock-posthog.ts, which scopes the forcing to this
// journey's signed-in viewer by distinct_id — the other journeys
// evaluate the registry fallbacks), the board surface's live changes ride
// the board topic through the v2 transport, folded into the EXISTING
// fold and store. A viewer's page observes a teammate's card create,
// edit, assign, tag, move and resolve arrive in-frame with ZERO
// getBoardSnapshot calls after its initial load settles — the fold is
// the propagation path (each step asserted within a 10 s window, well
// under the 20 s poll period, so no change waited on a refetch), the
// fold's revision events keep the poll's cursor question answered from
// the cache, and the transport's arming is visible in its
// topic-version read.
// The observer's background polls are off (support/quiet.ts).
// Restoration: the card is resolved (resolved cards stay in the
// capsule, the seed tolerates them) and the created list is left — the
// seed's names carry the run id, so reruns never collide.
import { expect, test, type Browser, type Page } from './support/test';

import { card, column, gotoHydrated, scrollToCard } from './support/board';
import { muteBackgroundPolls, waitForQuiet } from './support/quiet';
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

test("a teammate's card changes arrive through the topic with zero snapshot reads", async ({
  page,
  browser,
}, testInfo) => {
  // The two-context journey walks the windowed columns (#139) several
  // times — the default 180 s does not cover it.
  test.setTimeout(420_000);
  const run = `rt2-${testInfo.retry}${Date.now() % 100000}`;
  const title = `RT2 card ${run}`;
  const listName = `RT2 list ${run}`;

  // ── the observer: join the topic, then open the zero-refetch window ──
  // The flag-on marker: the v2 transport's topic-version read (only the
  // rt module issues it, and only when enabled — flag off never sees it).
  const topicVersionReads: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('realtime_topic_versions')) {
      topicVersionReads.push(request.url());
    }
  });
  // The client's own initial snapshot rides the v2 source's fetch; the
  // zero-refetch window opens only after it has landed.
  const initialSnapshot = page.waitForResponse(
    (res) => /\/_server\/data\/getBoardSnapshot/.test(res.url()),
    { timeout: 30_000 },
  );
  await muteBackgroundPolls(page);
  await gotoHydrated(page, boardPath);
  await initialSnapshot;
  await expect(page.getByText('Seed card 4').first()).toBeVisible();

  // The v2 transport armed itself: it read the board topic's version
  // before joining (flag off would leave this read at zero).
  await expect
    .poll(() => topicVersionReads.length, {
      timeout: 15_000,
      message: 'the v2 transport read the topic version (the flag-on marker)',
    })
    .toBeGreaterThanOrEqual(1);

  // The open burst settles first (hydration's pulls, the #251
  // refresh-on-join, the warm fetches): from here on, every
  // getBoardSnapshot is a propagation refetch and fails the run.
  await waitForQuiet(page);

  // The Offline chip reads the wire that CARRIES the board (card #289's
  // follow-up): with the flag on that is the v2 transport, whose topic
  // version this page just read — so once the join subscribes the chip
  // must be absent. Before the arm-aware status accessor, the chip read
  // the v1 producer's status, which never opens on this surface — the
  // pill showed Offline forever while the topic still folded changes.
  // (Exact match: the view-only notice's "Offline · read only" is a
  // different, permission-shaped pill.)
  await expect(page.getByText('Offline', { exact: true })).toHaveCount(0);

  // Every non-websocket server request from here on, judged at the end.
  const serverRequests: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'websocket') return;
    const url = request.url();
    if (url.includes('/_server/') || url.includes(':54321')) {
      serverRequests.push(url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]!);
    }
  });

  // ── the teammate: same board, another context, real UI ops ───────────
  const olivia = await pageAs(browser, authFile('owner'));
  await gotoHydrated(olivia, boardPath);
  const drawer = olivia.getByRole('complementary');

  await test.step('create a card', async () => {
    const backlog = column(olivia, 'Backlog');
    await backlog.getByRole('button', { name: '+ Add card' }).click();
    await backlog.getByPlaceholder('Card title…').fill(title);
    await backlog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(card(backlog, title)).toBeVisible();
    await expect(card(backlog, title).getByText('Syncing')).toHaveCount(0);
    // The observer sees it in one frame of the fold — no refetch on her
    // side. The seeded Backlog is windowed (#139): the new card sits at
    // its end, below the fold — scroll the column to it first.
    await scrollToCard(page, title);
    await expect(card(page, title)).toBeVisible({ timeout: 10_000 });
  });

  await test.step('rename the card', async () => {
    const renamed = `${title} renamed`;
    await card(olivia, title).click();
    await drawer.getByRole('tab', { name: 'Details' }).click();
    const titleInput = drawer.getByRole('textbox', { name: 'Title' });
    await titleInput.fill(renamed);
    await titleInput.press('Enter');
    await expect(card(olivia, renamed)).toBeVisible();
    await scrollToCard(page, renamed);
    await expect(card(page, renamed)).toBeVisible({ timeout: 10_000 });
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(drawer).toBeHidden();
  });

  await test.step('assign Mia', async () => {
    const renamed = `${title} renamed`;
    await card(olivia, renamed).click();
    await drawer.getByRole('tab', { name: 'Details' }).click();
    await drawer.getByRole('button', { name: '+ Assign' }).click();
    await drawer.getByRole('button', { name: 'Mia Member' }).click();
    // The author's own echo retires; the observer reads the same join row.
    await expect(drawer.getByTitle('Unassign Mia Member')).toBeVisible();
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(drawer).toBeHidden();
    // Mia's drawer reads the store the engine's merge ingested (the
    // drawer opens on chat — the assignees live on the settings tab).
    await scrollToCard(page, renamed);
    await card(page, renamed).click();
    const miaDrawer = page.getByRole('complementary');
    await miaDrawer.getByRole('tab', { name: 'Details' }).click();
    await expect(miaDrawer.getByTitle('Unassign Mia Member')).toBeVisible({ timeout: 10_000 });
    await miaDrawer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(miaDrawer).toBeHidden();
  });

  await test.step('tag the card', async () => {
    const renamed = `${title} renamed`;
    const tagName = `rt2-${run}`;
    await card(olivia, renamed).click();
    await drawer.getByRole('tab', { name: 'Details' }).click();
    await drawer.getByPlaceholder('+ tag…').fill(tagName);
    // A unique name: the create-with-description form, then Create & add.
    await drawer.getByRole('button', { name: `+ Create “${tagName}”` }).click();
    await drawer.getByRole('button', { name: 'Create & add' }).click();
    await expect(drawer.getByText(`#${tagName}`).first()).toBeVisible();
    // The drawer-close × (the header's; the chip's remove × is named the
    // same but sits later in the DOM).
    await drawer.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(drawer).toBeHidden();
    // The attach folds as a card-touch on BOTH sides — resolved by the
    // fold's card-view fetch, never a snapshot refetch (asserted below).
    await scrollToCard(page, renamed);
    await card(page, renamed).click();
    const miaDrawer = page.getByRole('complementary');
    await miaDrawer.getByRole('tab', { name: 'Details' }).click();
    await expect(miaDrawer.getByText(`#${tagName}`).first()).toBeVisible({ timeout: 10_000 });
    await miaDrawer.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(miaDrawer).toBeHidden();
  });

  await test.step('move the card to To do', async () => {
    const renamed = `${title} renamed`;
    await waitForQuiet(olivia);
    await card(olivia, renamed).dragTo(column(olivia, 'To do'));
    await scrollToCard(olivia, renamed);
    await expect(card(column(olivia, 'To do'), renamed)).toBeVisible();
    // The observer's in-frame proof of the move: the card LEFT her
    // Backlog (the fold's card row carried the new list_id). Her To do
    // column is windowed (#139, ~60 seeded cards) and the drop lands at
    // an arbitrary position in it — visibility there is the author's
    // assertion above, not the observer's.
    await expect(card(column(page, 'Backlog'), renamed)).toHaveCount(0, { timeout: 10_000 });
  });

  await test.step('resolve the card', async () => {
    const renamed = `${title} renamed`;
    await card(olivia, renamed).click();
    await drawer.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(card(olivia, renamed)).toHaveCount(0);
    await expect(card(page, renamed)).toHaveCount(0, { timeout: 10_000 });
    // The open drawer overlays the list row's tail — close it before the
    // next step reaches for '+ Add list' underneath it.
    await drawer.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(drawer).toBeHidden();
  });

  await test.step('create a list', async () => {
    await olivia.getByRole('button', { name: '+ Add list' }).click();
    await olivia.getByPlaceholder('List name…').fill(listName);
    await olivia.getByRole('button', { name: 'Add list', exact: true }).click();
    await expect(column(olivia, listName)).toBeVisible();
    await expect(column(page, listName)).toBeVisible({ timeout: 10_000 });
  });

  // ── the verdict: the topic carried every change, nothing re-read ─────
  // The propagation proof is structural: every observer assertion above
  // used a 10 s window — well under the engine's 20 s poll period — so
  // no change could have arrived via a poll-and-refetch; they all rode
  // the topic's fold, and the fold's revision events keep the poll's
  // cursor question answered from the cache (the poll re-feeds the
  // cached snapshot instead of refetching — its own #0032 contract).
  const snapshotReads = serverRequests.filter((url) => /_server\/data\/getBoardSnapshot/.test(url));
  expect(
    snapshotReads,
    `snapshot reads in the propagation window: ${snapshotReads.join(', ')}`,
  ).toEqual([]);

  await olivia.context().close();
});
