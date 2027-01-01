// Card #293's journey: with rt_v2_workspace on (the same flag-forced
// server and mock as card #291's workspace journey — this file rides
// that project), the inbox moves off its own subscription: the bell and
// the toast feed fold NOTHING — each id-only notice on the personal
// topic user:<uid> (0134) drives the ONE joined re-read, and
// notificationsStream is never requested. Two contexts of the same user
// prove the wire: a mention raises both bells in-frame (no poll could
// carry it — the v1 SSE producer would be a held stream; every window
// here is 10 s), a mark-read in one context drops the other's badge,
// and an invite accepted in one context flips the other's badge to
// Accepted (the #140 parity, now on the topic). The tag page's
// capsule refreshes on chat, a comment and a tag attach through D6's
// feed-changed notice — the v1 postgres_changes channel is gone, the
// workspace topic pings the same debounced window re-read.
// Restoration: Adam's mention row is marked read in-journey; Bea's
// membership (the accepted invite joins her) is removed at the end.
import { expect, test, type Browser, type Page } from './support/test';

import { card, gotoHydrated, liveBoard, scrollToCard } from './support/board';
import { signInWithMagicLink } from './support/auth';
import { waitForQuiet } from './support/quiet';
import { authFile, BEA, BOARDS, TAGS, WORKSPACE_ALPHA } from './support/seed';

test.use({ storageState: authFile('admin') });
test.use({ viewport: { width: 1440, height: 900 } });

const CHAT_PLACEHOLDER = '[data-placeholder^="Message "]';

/** A page in its own context (its own socket, its own flags evaluation). */
async function pageAs(browser: Browser, state: string): Promise<Page> {
  const context = await browser.newContext({
    storageState: state,
    serviceWorkers: 'block',
  });
  return context.newPage();
}

/** The bell badge's number ("Notifications, N unread"; 0 when absent). */
function unreadCount(page: Page): () => Promise<number> {
  return async () => {
    const label = await page
      .locator('button[title="Notifications"]')
      .getAttribute('aria-label', { timeout: 5_000 });
    const match = /(\d+) unread/.exec(label ?? '');
    return match ? Number(match[1]) : 0;
  };
}

/** Collect the page's notificationsStream requests — the v1 inbox
 *  producer. Flag ON it is never invoked: the count stays ZERO for the
 *  whole journey (the re-reads are getMyInbox, the joined display read). */
function v1InboxRequests(page: Page): () => string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (/notificationsStream/.test(request.url())) seen.push(request.url());
  });
  return () => seen;
}

const tagPath = `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`;

test('bell: a mention and its read state ride the personal topic across two contexts', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  // Two contexts of the SAME user (Adam): two sockets, one personal topic.
  const v1A = v1InboxRequests(page);
  await gotoHydrated(page, '/home');
  const countA = unreadCount(page);
  // Quiet first: a badge read before the inbox lands says 0.
  await waitForQuiet(page);
  const baseA = await countA();
  const b = await pageAs(browser, authFile('admin'));
  const v1B = v1InboxRequests(b);
  await gotoHydrated(b, '/home');
  const countB = unreadCount(b);
  await waitForQuiet(b);
  const baseB = await countB();

  const olivia = await pageAs(browser, authFile('owner'));
  await gotoHydrated(olivia, `/b/${BOARDS.roadmap}`);
  await liveBoard(olivia).getByTitle('Board chat').click();
  await test.step('Olivia mentions Adam in Roadmap chat', async () => {
    const composer = olivia.locator(CHAT_PLACEHOLDER);
    await composer.click();
    await composer.type(`${run} @`);
    await olivia.getByRole('button', { name: /^Adam Admin admin@/ }).click();
    await olivia.getByRole('button', { name: 'Send', exact: true }).click();
  });

  await test.step('both bells rise in-frame — the notice, not a poll', async () => {
    await expect.poll(countA, { timeout: 10_000, message: 'context A bell count' }).toBe(baseA + 1);
    await expect.poll(countB, { timeout: 10_000, message: 'context B bell count' }).toBe(baseB + 1);
  });

  // One item holds everything about one board, so more than one may go.
  await test.step('reading it in A drops B’s badge in-frame', async () => {
    await page.locator('button[title="Notifications"]').click();
    const row = page.locator('aside li').filter({ hasText: 'mentioned you' }).first();
    await row.getByTitle('Mark as read').click();
    await expect
      .poll(countB, { timeout: 10_000, message: 'context B bell count' })
      .toBeLessThanOrEqual(baseB);
  });

  // The v1 producer never ran on either context.
  expect(v1A(), 'context A notificationsStream requests').toEqual([]);
  expect(v1B(), 'context B notificationsStream requests').toEqual([]);
  await b.context().close();
  await olivia.context().close();
});

test('invite: an accept-elsewhere flips the badge in the other context', async ({ browser }) => {
  test.setTimeout(180_000);
  // Olivia invites Bea (a seeded profile outside the workspace — the
  // invitee's personal topic exists, 0134's email resolution). Bea signs
  // in ONCE (a second magic link inside the window hits the sign-in
  // rate limit); the second context CLONES the first's storage state —
  // two sockets, one personal topic, the same session.
  const olivia = await pageAs(browser, authFile('owner'));
  await gotoHydrated(olivia, `/w/${WORKSPACE_ALPHA}/people`);
  await olivia.getByRole('button', { name: 'Invite people' }).click();
  await olivia.getByPlaceholder('teammate@company.com').fill(BEA.email);
  await olivia.getByRole('button', { name: 'Invite', exact: true }).click();

  const contextA = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    serviceWorkers: 'block',
  });
  const a = await contextA.newPage();
  await signInWithMagicLink(a, BEA.email);
  await gotoHydrated(a, '/home');
  const contextB = await browser.newContext({
    storageState: await contextA.storageState(),
    serviceWorkers: 'block',
  });
  const b = await contextB.newPage();
  await gotoHydrated(b, '/home');

  // The newest invite row: an earlier run (a retry, a repeat) leaves its
  // own accepted one below it.
  const inviteRow = (page: Page) =>
    page.locator('aside li').filter({ hasText: 'invited you to' }).first();

  await test.step('the invite row lands live in both contexts', async () => {
    for (const [label, context] of [
      ['A', a],
      ['B', b],
    ] as const) {
      await context.locator('button[title="Notifications"]').click();
      await expect(
        inviteRow(context).getByRole('button', { name: 'Accept', exact: true }),
        `context ${label} invite row`,
      ).toBeVisible({ timeout: 10_000 });
    }
  });

  await test.step('accepting in A flips B’s badge to Accepted in-frame', async () => {
    await inviteRow(a).getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(
      inviteRow(b).getByText('Accepted'),
      'context B invite badge (the accept happened in A)',
    ).toBeVisible({ timeout: 10_000 });
  });

  // Restoration: the accept joined Bea — remove her membership again so
  // reruns (and the other journeys' fixtures) keep a clean roster.
  await test.step('restore: Olivia removes Bea from the roster', async () => {
    await gotoHydrated(olivia, `/w/${WORKSPACE_ALPHA}/people`);
    const row = olivia.locator('li').filter({ hasText: BEA.name });
    await row.getByRole('button', { name: `Actions for ${BEA.name}` }).click();
    await row.getByRole('menuitem', { name: 'Remove from workspace' }).click();
    await olivia.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(row).toHaveCount(0, { timeout: 10_000 });
  });

  await a.context().close();
  await b.context().close();
  await olivia.context().close();
});
test('tag page: chat, a comment and a tag attach refresh the capsule through the D6 notice', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  // Adam watches the perf tag's capsule; Olivia writes on Roadmap.
  await gotoHydrated(page, tagPath);
  // The baseline AFTER the feed's first page lands (the Show fallback
  // renders nothing while the first read is in flight — a count read
  // too early would see 0 and every later poll would mismatch). A fresh
  // seed has nothing citing the tag, so the empty line counts as landed.
  const feedRows = page.locator('[data-tag-event]');
  const nothingYet = page.getByText('Nobody has used this tag yet');
  await expect(feedRows.first().or(nothingYet)).toBeVisible({ timeout: 10_000 });
  const base = await feedRows.count();

  const olivia = await pageAs(browser, authFile('owner'));
  await gotoHydrated(olivia, `/b/${BOARDS.roadmap}`);

  await test.step('a chat message citing #perf', async () => {
    await liveBoard(olivia).getByTitle('Board chat').click();
    const composer = olivia.locator(CHAT_PLACEHOLDER);
    await composer.click();
    await composer.type(`${run} #`);
    await olivia.getByRole('button', { name: '#perf' }).click();
    await olivia.getByRole('button', { name: 'Send', exact: true }).click();
    await expect
      .poll(() => feedRows.count(), {
        timeout: 10_000,
        message: 'the capsule gains the chat event in-frame',
      })
      .toBe(base + 1);
  });

  await test.step('a comment citing #perf on a card (card 8)', async () => {
    // A fresh load: the open chat panel overlays the columns and would
    // swallow the card click (the drawer needs an unobstructed column).
    await gotoHydrated(olivia, `/b/${BOARDS.roadmap}`);
    // The capsule's comment events are the comments that CITE the tag
    // (the 0077 body parser) — a plain comment on a tagged card writes
    // no event. Type the citation through the composer's # menu.
    const drawerCard = card(olivia, 'Seed card 8');
    await scrollToCard(olivia, 'Seed card 8');
    await drawerCard.locator('p').first().click();
    await olivia.getByRole('tab', { name: /Comments/ }).click();
    const composer = olivia.locator('[data-placeholder="Write a comment"]');
    await composer.click();
    await composer.type(`${run} #`);
    await olivia.getByRole('button', { name: '#perf' }).click();
    await olivia.getByRole('button', { name: 'Send', exact: true }).click();
    await expect
      .poll(() => feedRows.count(), {
        timeout: 10_000,
        message: 'the capsule gains the comment event in-frame',
      })
      .toBe(base + 2);
  });

  await test.step('a tag attach (the perf tag onto card 5)', async () => {
    // The first Escape leaves the text box, the second closes the drawer.
    await olivia.keyboard.press('Escape');
    await olivia.keyboard.press('Escape');
    // The drawer is closed once the address drops its ?card=.
    await expect(olivia).not.toHaveURL(/[?&]card=/);
    const card5 = card(olivia, 'Seed card 5');
    await scrollToCard(olivia, 'Seed card 5');
    await card5.locator('p').first().click({ timeout: 20_000 });
    // The tag input lives on the drawer's Details tab (the click above
    // opened Comments for the composer).
    await olivia.getByRole('tab', { name: 'Details' }).click();
    await olivia.getByRole('button', { name: 'Add a tag' }).click();
    const tagInput = olivia.getByPlaceholder('Find or create a tag…');
    await tagInput.fill('perf');
    await tagInput.press('Enter');
    await tagInput.press('Escape');
    await expect
      .poll(() => feedRows.count(), {
        timeout: 10_000,
        message: 'the capsule gains the attach event in-frame',
      })
      .toBe(base + 3);
  });

  // Restoration: detach the tag again (the capsule's own event rows stay
  // — their text carries the run id, so reruns never collide).
  await olivia.locator('button[title="Remove #perf"]').first().click();
  await expect(olivia.locator('button[title="Remove #perf"]')).toHaveCount(0, {
    timeout: 10_000,
  });
  await olivia.context().close();
});
