// J5: membership and access — the two ways a person ends up able to see
// things. An admin's invite (email-less local stack: the members page
// shows the accept link) accepted on the invite page; and a blocked
// mention turned into an access request the admin grants from the bell.
// Both journeys restore the seed: Otto's membership is removed, Vic's
// granted board access is set back to None.
import { expect, test, type Browser, type Page } from '@playwright/test';

import { gotoHydrated, liveBoard } from './support/board';
import { authFile, BOARDS, ROLES, WORKSPACE_ALPHA } from './support/seed';

async function pageAs(browser: Browser, role: keyof typeof ROLES): Promise<Page> {
  const context = await browser.newContext({
    storageState: authFile(role),
    serviceWorkers: 'block',
  });
  return context.newPage();
}

test.use({ storageState: authFile('owner') });

test('invite → the accept page joins the workspace → the roster updates live', async ({
  page,
  browser,
}) => {
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/members`);

  let acceptUrl = '';
  await test.step('the owner invites Otto', async () => {
    await page.getByPlaceholder('teammate@company.com').fill(ROLES.outsider.email);
    await page.getByRole('button', { name: 'Invite', exact: true }).click();
    // No email provider locally: the members page surfaces the accept
    // link itself (the same URL the email would carry).
    const link = page.locator('input[readonly]');
    await expect(link).toBeVisible();
    acceptUrl = await link.inputValue();
    expect(acceptUrl).toMatch(/^http:\/\/localhost:3000\/invite\//);
    await expect(page.getByText(ROLES.outsider.email).first()).toBeVisible();
  });

  const otto = await pageAs(browser, 'outsider');
  try {
    await test.step('Otto accepts and lands in the workspace', async () => {
      await gotoHydrated(otto, acceptUrl);
      await expect(otto).toHaveURL('/');
      // His current workspace is the one he just joined.
      await expect(otto.getByTitle('Switch workspace')).toHaveText(/Seed Alpha/);
    });

    await test.step('the roster updates without a reload on the owner’s page', async () => {
      const row = page.locator('li').filter({ hasText: 'Otto Outsider' });
      await expect(row).toBeVisible();
    });
  } finally {
    await otto.close();
  }

  await test.step('restore: the owner removes Otto', async () => {
    const row = page.locator('li').filter({ hasText: 'Otto Outsider' });
    await row.getByRole('button', { name: 'Remove' }).click();
    await page.getByRole('button', { name: 'Really remove?' }).click();
    await expect(page.locator('li').filter({ hasText: 'Otto Outsider' })).toHaveCount(0);
  });
});

test('a blocked mention becomes an access request the admin grants from the bell', async ({
  page,
  browser,
}) => {
  const run = Date.now().toString(36);
  const body = `J5 private ping ${run}`;

  // Mia can edit the Private board; Vic (a member) has no access to it.
  const mia = await pageAs(browser, 'member');
  const vic = await pageAs(browser, 'viewer');
  let failed = false;
  try {
    await test.step('Mia mentions Vic — who cannot see the board', async () => {
      await gotoHydrated(mia, `/b/${BOARDS.private}`);
      await liveBoard(mia).getByTitle('Board chat').click();
      const composer = mia.locator(
        '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
      );
      await composer.click();
      await composer.type(`${body} @`);
      await mia.getByRole('button', { name: /Vic Viewer/ }).click();
      await mia.getByRole('button', { name: 'Send', exact: true }).click();

      await expect(mia.getByText(/Vic Viewer can’t see this board/)).toBeVisible();
      await mia.getByRole('button', { name: 'Ask admins to grant access' }).click();
      await expect(mia.getByText(/Asked the workspace admins/)).toBeVisible();
    });

    await test.step('Olivia grants it from her bell', async () => {
      // The owner's page is already signed in (this test's storageState).
      await gotoHydrated(page, '/legal/terms');
      await page.getByTitle('Notifications').click();
      // A leftover request from an interrupted run matches too — the
      // grant resolves the board+subject pair for every admin at once,
      // so click the first and require them all gone.
      const grant = page
        .locator('li')
        .filter({ hasText: 'Vic Viewer' })
        .getByRole('button', { name: 'Grant', exact: true });
      await expect(grant.first()).toBeVisible();
      await grant.first().click();
    });

    await test.step('Vic can now open the board', async () => {
      // The durable proof of the grant — it does not depend on any
      // page's realtime having delivered the resolution.
      await gotoHydrated(vic, `/b/${BOARDS.private}`);
      await expect(vic.getByRole('button', { name: 'Private', exact: true })).toBeVisible();
    });

    await test.step('the request leaves the bell after a reload', async () => {
      // The grant resolves the request server-side (the row is deleted).
      // In-session the bell may keep showing it: the inbox's realtime
      // channel filters on user_id, and with the notifications table at
      // replica identity DEFAULT Supabase cannot evaluate that filter
      // on DELETE payloads, so the delete never reaches the page and
      // the feed only re-snapshots on events that DO arrive (reported
      // on #154). The durable assertion is a fresh load: the new
      // snapshot reflects the resolved request.
      await gotoHydrated(page, '/legal/terms');
      await page.getByTitle('Notifications').click();
      await expect(
        page.locator('li').filter({ hasText: 'asked you to give Vic Viewer access' }),
      ).toHaveCount(0);
    });
  } catch (journeyError) {
    failed = true;
    throw journeyError;
  } finally {
    await mia.close();
    await vic.close();
    // Restore the seed: Vic's granted access goes back to None. It MUST
    // run even when an assert failed — a leftover grant would break the
    // blocked-mention step of every later run — and a restore that
    // fails on a green journey FAILS the test: a silent leftover grant
    // would poison the seed just as badly. A journey failure stays the
    // reported failure.
    try {
      await gotoHydrated(page, `/b/${BOARDS.private}`);
      await liveBoard(page).getByTitle('Board settings — name, description, member access').click();
      // The access list always shows Vic (a workspace member) with his
      // current segment — so WAIT for the row, never skip: a silently
      // skipped restore would leave the grant in place for every later
      // run (a raced panel render must fail the test, not pass it).
      const row = page.locator('li').filter({ hasText: 'Vic Viewer' });
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: 'None', exact: true }).click();
      await expect(row.getByRole('button', { name: 'None', exact: true })).toHaveClass(
        /bg-indigo-600/,
      );
      // Durability: the highlighted class above can be the optimistic
      // write (the UI reverts silently when the server rejects — see
      // the #154 bug reports). A fresh load re-reads the access from
      // the server; the restore counts only if None survives it.
      await gotoHydrated(page, `/b/${BOARDS.private}`);
      await liveBoard(page).getByTitle('Board settings — name, description, member access').click();
      await expect(row).toBeVisible();
      await expect(row.getByRole('button', { name: 'None', exact: true })).toHaveClass(
        /bg-indigo-600/,
      );
    } catch (restoreError) {
      if (!failed) throw restoreError;
      console.error(
        '[j5] Vic-access restore failed (journey failure reported above):',
        restoreError,
      );
    }
  }
});
