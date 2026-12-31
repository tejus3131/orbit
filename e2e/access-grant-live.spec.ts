// #123 — access-changing states, the two live halves:
//
//  1. GRANT: a private chip re-resolves to a live chip in <1s, no
//     refresh, on an already-open page. Mia cites the Private board in
//     Roadmap chat; Vic (no access) sees "🔒 private board". Olivia
//     grants Vic View on Private from the board settings — Vic's open
//     page unlocks the chip in-frame: his workspace stream hears his own
//     board_access row (RLS delivers it to him alone), re-reads the
//     detail, and the lock context reconciles without a navigation.
//  2. REVOKE: while Mia is viewing the Private board (her seed grant),
//     Olivia removes her access — the open page shows its 403 face
//     in-frame (no navigation), and the unsent chat draft she was typing
//     is still saved on the device afterwards.
//
// Both journeys restore the seed in a FRESH owner context (j5's rule: a
// restore that fails on a green journey fails the test).
import { expect, test, type Browser, type Page } from './support/test';

import { gotoHydrated, liveBoard } from './support/board';
import { authFile, BOARDS, ROLES } from './support/seed';
import { sayYes } from './support/confirm';

async function pageAs(browser: Browser, role: keyof typeof ROLES): Promise<Page> {
  const context = await browser.newContext({
    storageState: authFile(role),
    serviceWorkers: 'block',
  });
  return context.newPage();
}

/** The board settings' member access row for a member, on an open
 *  settings panel. */
function accessRow(page: Page, memberName: string) {
  return page.locator('li').filter({ hasText: memberName });
}

async function openBoardSettings(page: Page, boardId: string): Promise<void> {
  await gotoHydrated(page, `/b/${boardId}`);
  await liveBoard(page).getByTitle('Board settings — name, description, member access').click();
}

const CHAT_PLACEHOLDER =
  '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]';

test.use({ storageState: authFile('owner') });

test('grant → a private board chip becomes a live chip in <1s, no refresh', async ({
  page,
  browser,
}) => {
  const mia = await pageAs(browser, 'member');
  const vic = await pageAs(browser, 'viewer');
  let failed = false;
  let grantStart = 0;
  // .first(): repeated runs leave several chat messages citing Private
  // on Roadmap; any ONE unlocked chip proves the flip.
  const unlocked = vic.locator(`span.orb-board-ref[data-board-id="${BOARDS.private}"]`).first();
  try {
    await test.step('Mia cites the Private board in Roadmap chat', async () => {
      await gotoHydrated(mia, `/b/${BOARDS.roadmap}`);
      await liveBoard(mia).getByTitle('Board chat').click();
      const composer = mia.locator(CHAT_PLACEHOLDER);
      await composer.click();
      // The # menu offers cross-board citations: Private is in Mia's
      // RLS-visible board list (she holds edit on it).
      await composer.type('grant target #');
      await mia.getByRole('button', { name: 'Private · board' }).click();
      await mia.getByRole('button', { name: 'Send', exact: true }).click();
      // The chip rendered on the author's side resolves to the name.
      await expect(mia.locator('span.orb-board-ref', { hasText: 'Private' }).first()).toBeVisible();
    });

    await test.step('Vic, on his already-open Roadmap page, sees the locked chip', async () => {
      await gotoHydrated(vic, `/b/${BOARDS.roadmap}`);
      await liveBoard(vic).getByTitle('Board chat').click();
      const locked = vic
        .locator('span.orb-locked-ref')
        .filter({ hasText: 'private board' })
        .first();
      await expect(locked).toBeVisible();
      // The no-refresh marker rides the live document: a reload would
      // wipe it, so its survival after the flip is the in-frame proof.
      await vic.evaluate(() => {
        (globalThis as { __orbNoReload?: string }).__orbNoReload = 'alive';
      });
    });

    await test.step('Olivia grants Vic View on Private', async () => {
      await openBoardSettings(page, BOARDS.private);
      const row = accessRow(page, ROLES.viewer.name);
      await expect(row).toBeVisible();
      // The clock: the criterion measures from the GRANT itself.
      grantStart = Date.now();
      await row.getByRole('button', { name: 'View', exact: true }).click();
    });

    await test.step('Vic’s chip unlocks in <1s, no refresh', async () => {
      // Whatever the grant click consumed is subtracted honestly — a
      // slow grant leaves no slack, and the flip must still beat 1s.
      const remaining = grantStart + 1_000 - Date.now();
      await expect(unlocked).toBeVisible({ timeout: Math.max(remaining, 1) });
      await expect(unlocked).toHaveText('Private');
      expect(
        await vic.evaluate(() => (globalThis as { __orbNoReload?: string }).__orbNoReload),
      ).toBe('alive');
    });
  } catch (journeyError) {
    failed = true;
    throw journeyError;
  } finally {
    await mia.close();
    await vic.close();
    // Restore the seed: Vic's granted access goes back to None — in a
    // FRESH owner context, and durable across a reload (j5's bar).
    try {
      await openBoardSettings(page, BOARDS.private);
      const row = accessRow(page, ROLES.viewer.name);
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: 'None', exact: true }).click();
      await sayYes(page, 'Remove access');
      await openBoardSettings(page, BOARDS.private);
      await expect(row).toBeVisible();
      await expect(row.getByRole('button', { name: 'None', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    } catch (restoreError) {
      if (!failed) throw restoreError;
      // oxlint-disable-next-line no-console -- e2e runs in Node, not the app (j5's pattern).
      console.error('[access-grant] Vic-access restore failed:', restoreError);
    }
  }
});

test('revoke while viewing → the 403 face in-frame, the unsent draft saved locally', async ({
  page,
  browser,
}) => {
  const draftText = 'unsent revoke draft #123';
  const mia = await pageAs(browser, 'member');
  let failed = false;
  try {
    await test.step('Mia is on her granted Private board, typing an unsent draft', async () => {
      await gotoHydrated(mia, `/b/${BOARDS.private}`);
      await liveBoard(mia).getByTitle('Board chat').click();
      const composer = mia.locator(CHAT_PLACEHOLDER);
      await composer.click();
      await composer.type(draftText);
      // Saved as typed, per device (the #123 draft store).
      await expect
        .poll(() =>
          mia.evaluate((key) => localStorage.getItem(`orb-draft:chat:${key}`), BOARDS.private),
        )
        .toBe(draftText);
      // The no-refresh marker: the 403 face must REPLACE the board
      // in this same document.
      await mia.evaluate(() => {
        (globalThis as { __orbNoReload?: string }).__orbNoReload = 'alive';
      });
    });

    await test.step('Olivia removes Mia’s access', async () => {
      await openBoardSettings(page, BOARDS.private);
      const row = accessRow(page, ROLES.member.name);
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: 'None', exact: true }).click();
      await sayYes(page, 'Remove access');
    });

    await test.step('Mia’s open page shows the 403 face — no navigation', async () => {
      await expect(mia.getByText("You don't have access to this board")).toBeVisible();
      expect(mia.url()).toContain(`/b/${BOARDS.private}`);
      expect(
        await mia.evaluate(() => (globalThis as { __orbNoReload?: string }).__orbNoReload),
      ).toBe('alive');
      // The draft outlived the surface that died under it.
      expect(
        await mia.evaluate((key) => localStorage.getItem(`orb-draft:chat:${key}`), BOARDS.private),
      ).toBe(draftText);
    });
  } catch (journeyError) {
    failed = true;
    throw journeyError;
  } finally {
    await mia.close();
    // Restore the seed: Mia's edit grant comes back — fresh context,
    // durable across a reload.
    try {
      await openBoardSettings(page, BOARDS.private);
      const row = accessRow(page, ROLES.member.name);
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: 'Write', exact: true }).click();
      await openBoardSettings(page, BOARDS.private);
      await expect(row).toBeVisible();
      await expect(row.getByRole('button', { name: 'Write', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    } catch (restoreError) {
      if (!failed) throw restoreError;
      // oxlint-disable-next-line no-console -- e2e runs in Node, not the app (j5's pattern).
      console.error('[access-grant] Mia-access restore failed:', restoreError);
    }
  }
});
