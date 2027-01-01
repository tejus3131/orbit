// The canonical test at the member level (card #134's checklist: "rename a
// member name: same" — same as the card-title criterion one line above it).
// A ONE-ROW change — a member's display name, edited by its owner on
// /profile (there is no UI for renaming another member) — must update every
// surface naming that member on an observing page in one frame, with ZERO
// network calls. The surfaces, and where each reads the name:
//   - the roster row on the members page — MembersList resolves the store's
//     roster (`entities.membersOfWorkspace`) and renders `display_name` from
//     the row it holds;
//   - a rendered @mention chip in board chat — the chat's markdown context
//     resolves members from the entity store (chat/chips.ts
//     `membersOfWorkspace`) and the mention pass names the chip from the
//     resolved row (markdown.ts styleReferences), the id travels, not the name.
// The shape is the card-rename canonical's (canonical-card-rename.spec.ts):
// two observer pages, request counters installed after their settles, the
// window judged FROM THE RENAME'S SEND (a renameStart timestamp — #317's
// lesson: a request can only be propagation if the rename can have caused
// it), and the seed display name restored after, in a fresh context, so a CI
// retry starts from the seed.
//
// Like J6 and the card rename, this journey measures fetches on a shared
// realtime fabric, so it runs in its own Playwright project
// (`chromium-canonical-members`) strictly after the other canonical
// journeys — a concurrently running journey's writes legitimately resync
// open observers, and those fetches would read as propagation refetches
// that are not (playwright.config.ts).
import { expect, test, type Browser, type Page } from './support/test';

import { gotoHydrated } from './support/board';
import { holdFor, muteBackgroundPolls, waitForQuiet } from './support/quiet';
import { authFile, BOARDS, ROLES, USERS, WORKSPACE_ALPHA } from './support/seed';

test.use({ storageState: authFile('member') });

const SEED_NAME = ROLES.viewer.name; // "Vic Viewer"
const VIC_EMAIL = 'viewer@example.test';
/** The renamed display name — not the seed, so "old name gone" is told
 *  apart from the new one by exact text. */
const renamed = `Vic e2e-${Date.now().toString(36)}`;

type Seen = { method: string; url: string; at: number };

/** Every non-websocket request the page makes once installed: server
 *  functions and direct Supabase REST/auth/storage reads. Realtime
 *  websockets are transport, not refetches, and are excluded. Each entry
 *  carries its arrival time: the propagation window is judged from the
 *  rename's send onward (a request can only be propagation if the rename
 *  can have caused it); the observers' own loads and read-state flushes
 *  land before that and are load-time activity, which the settles below
 *  must still finish first. */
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

/** Restore the seeded display name through the same UI (/profile), in a
 *  fresh context, so a CI retry (retries: 1) starts from the seed — the
 *  standalone restore test below runs only after the whole file, never
 *  between attempt and retry. A fresh load makes the guard pass only when
 *  the database holds the seed name. */
async function restoreViewerName(browser: Browser): Promise<void> {
  const restoreCtx = await browser.newContext({
    storageState: authFile('viewer'),
    serviceWorkers: 'block',
  });
  const restore = await restoreCtx.newPage();
  try {
    await gotoHydrated(restore, '/home/profile');
    const name = restore.getByLabel('Display name');
    await expect(name).toHaveValue(/./);
    // Idempotent: a second restore after an already-clean seed must not
    // wait for a POST the save never sends (the form still submits, so
    // the value check guards it).
    if ((await name.inputValue()) !== SEED_NAME) {
      const post = restore.waitForResponse(
        (r) => r.url().includes('/_server/') && r.request().method() === 'POST',
      );
      await name.fill(SEED_NAME);
      await restore.getByRole('button', { name: 'Save changes' }).click();
      await post;
    }
    // A fresh load makes this guard pass only when the database holds
    // the seed name.
    await gotoHydrated(restore, '/home/profile');
    await expect(restore.getByLabel('Display name')).toHaveValue(SEED_NAME);
  } finally {
    await restoreCtx.close();
  }
}

test('a member rename reaches the roster and the mention chip in one frame, with zero network calls', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);

  // ── the observer's setup (writes BEFORE the measure window) ──────────
  await muteBackgroundPolls(page);
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/people`);
  const rosterRow = page.locator('li').filter({ hasText: VIC_EMAIL });
  await expect(rosterRow).toBeVisible();
  await expect(rosterRow.getByText(SEED_NAME, { exact: true })).toBeVisible();

  // A board-chat message mentioning Vic: a chip resolving the id to the
  // store's current name. Posted here, from Mia — the run id keeps
  // repeated journeys' rows apart (the seeded board's chat accumulates
  // every run's message, J4's tombstone rule).
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await page.getByTitle('Board chat').click();
  const composer = page.locator('[data-placeholder^="Message "]');
  const body = `Canonical member rename ${Date.now().toString(36)} @`;
  await composer.click();
  await composer.type(body);
  await page.getByRole('button', { name: /^Vic Viewer viewer@/ }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const message = page.locator('[data-msg-id]').filter({ hasText: body.replace(' @', '') });
  await expect(message).toBeVisible();
  const chip = message.locator(`.orb-mention[data-user-id="${USERS.vic}"]`);
  await expect(chip).toHaveText(`@${SEED_NAME}`);
  const messageId = await message.getAttribute('data-msg-id');
  expect(messageId, 'the posted message carries its id').toBeTruthy();
  // Close the panel: it is a full-screen overlay (nothing underneath is
  // clickable while it is open).
  await page.getByTitle('Close', { exact: true }).click();
  await expect(page.locator('[data-msg-id]')).toHaveCount(0, { timeout: 10_000 });

  // The roster observer returns to the members page and STAYS there —
  // the surface it holds at judge time (the journey's own url guard
  // below pins it). The chip's live assertion is observer 2's open chat
  // panel: one page cannot hold both panels (the board's panel system
  // is one-owner), and the mention chip resolves from the same store
  // row either way.
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/people`);
  await expect(rosterRow.getByText(SEED_NAME, { exact: true })).toBeVisible();
  await waitForQuiet(page);

  // Observer 2: a second page of the SAME member, holding the chat panel
  // open on the mentioning message (via the board's own chat deep link).
  // Its own page loads (the chat fetch) must land BEFORE the window so
  // nothing is excused by load-time activity.
  const chatPage = await page.context().newPage();
  await muteBackgroundPolls(chatPage);
  let chatSeen: () => Seen[] = () => [];
  try {
    await gotoHydrated(chatPage, `/b/${BOARDS.roadmap}?chat=${messageId}`);
    const chatMessage = chatPage
      .locator('[data-msg-id]')
      .filter({ hasText: body.replace(' @', '') });
    const chatChip = chatMessage.locator(`.orb-mention[data-user-id="${USERS.vic}"]`);
    await expect(chatMessage).toBeVisible();
    await expect(chatChip).toHaveText(`@${SEED_NAME}`);
    await waitForQuiet(chatPage);

    // ── the zero-network window on BOTH observers: everything their
    // pages fetch from the rename's send until every surface has moved
    // (plus a settle) is a propagation refetch. The rename's own POST
    // happens on the actor's page, so each observer's count is exactly
    // ZERO.
    const seen = collectRequests(page);
    chatSeen = collectRequests(chatPage);

    let failed = false;
    const actorCtx = await browser.newContext({
      storageState: authFile('viewer'),
      serviceWorkers: 'block',
    });
    const vic = await actorCtx.newPage();
    try {
      await gotoHydrated(vic, '/home/profile');
      const name = vic.getByLabel('Display name');
      await expect(name).toHaveValue(SEED_NAME);
      // The propagation window starts at the rename's send: a request
      // can only be propagation if the rename can have caused it. The
      // observers' own loads and chat-seen flushes land before this
      // (CI's slower backfill can stretch them past the counter
      // install, but never past the cause).
      const renameStart = Date.now();
      const renamePost = vic.waitForResponse(
        (r) => r.url().includes('/_server/') && r.request().method() === 'POST',
      );
      await name.fill(renamed);
      await vic.getByRole('button', { name: 'Save changes' }).click();
      await renamePost;
      await expect(vic.getByLabel('Display name')).toHaveValue(renamed);

      // Every observer surface moved in place — no reload, no
      // navigation: the roster row reads the NEW name, the old name is
      // gone from it, and the observing page's rendered @mention chip
      // (observer 2's open chat panel) labels the member with it.
      await expect(rosterRow.getByText(renamed, { exact: true })).toBeVisible();
      await expect(rosterRow.getByText(SEED_NAME, { exact: true })).toHaveCount(0);
      await expect(chatChip).toHaveText(`@${renamed}`);
      expect(page.url()).toContain('/people');
      // Let any late fetch land inside the window before judging.
      await holdFor(page, 2_000);

      // THE CRITERION: zero network calls on EITHER observing page from
      // the rename's send onward. The repaint rode the entity store (the
      // roster's one write), not a re-read: the roster row resolves the
      // store's member row, the mention chip's name resolves from the
      // same row inside the markdown pass. A single request here is a
      // surface reading a copy.
      for (const [who, seenOn] of [
        ['the roster observer', seen],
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
      // masquerade as a propagation failure; the restore test below
      // still fails independently if the seed is stuck.
      if (failed) await restoreViewerName(browser).catch(() => {});
    }

    // Leave the seed as the other journeys found it.
    await restoreViewerName(browser);
  } finally {
    await chatPage.close().catch(() => {});
  }
});

test('the member-rename journey restores the seed display name', async ({ browser }) => {
  await restoreViewerName(browser);
});
