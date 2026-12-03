// J5: membership and access — the two ways a person ends up able to see
// things. An admin's invite (email-less local stack: the members page
// shows the accept link) accepted on the invite page; and a blocked
// mention turned into an access request the admin grants from the bell.
// Both journeys restore the seed: Otto's membership is removed, Vic's
// granted board access is set back to None.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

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
  let failed = false;
  let ottoCtx: BrowserContext | undefined;
  try {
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

    ottoCtx = await browser.newContext({
      storageState: authFile('outsider'),
      serviceWorkers: 'block',
    });
    const otto = await ottoCtx.newPage();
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
  } catch (journeyError) {
    failed = true;
    throw journeyError;
  } finally {
    if (ottoCtx) await ottoCtx.close().catch(() => {});
    // Restore the seed: Otto's membership is removed — in a FRESH owner
    // context, like every restore here (a test timeout tears this
    // test's pages down mid-flight, and the restore must not depend on
    // whatever state they died in). A leftover member breaks every
    // later run at the invite step ("That person is already in this
    // workspace"), so the restore MUST run even when the journey
    // failed — and one that fails on a green journey FAILS the test;
    // a journey failure stays the reported failure. A pending invite
    // left by a failed accept is harmless: the next invite reuses its
    // row with a fresh token (upsert on workspace+email).
    const restoreCtx = await browser.newContext({
      storageState: authFile('owner'),
      serviceWorkers: 'block',
    });
    const restore = await restoreCtx.newPage();
    try {
      await gotoHydrated(restore, `/w/${WORKSPACE_ALPHA}/members`);
      // The roster has rendered — a seed member's row proves the list
      // is live — before Otto's row is judged.
      await expect(restore.locator('li').filter({ hasText: 'Mia Member' })).toBeVisible();
      const ottoRow = restore.locator('li').filter({ hasText: 'Otto Outsider' });
      // On a green journey Otto MUST be here — the roster step proved
      // the join — so wait, never skip: a silently skipped restore
      // would leave the member in place for every later run. (A failed
      // journey may have ended before Otto joined; then there is
      // nothing to remove and the probe below finds no row.)
      if (!failed) await expect(ottoRow).toBeVisible();
      if (await ottoRow.count()) {
        await ottoRow.getByRole('button', { name: 'Remove' }).click();
        await restore.getByRole('button', { name: 'Really remove?' }).click();
        // Durability: the same-page disappearance can be the optimistic
        // write (the UI reverts silently when the server rejects — see
        // the #154 bug reports). A fresh load re-reads the roster; the
        // restore counts only if the removal survives it.
        await gotoHydrated(restore, `/w/${WORKSPACE_ALPHA}/members`);
        await expect(restore.locator('li').filter({ hasText: 'Mia Member' })).toBeVisible();
        await expect(ottoRow).toHaveCount(0);
      }
    } catch (restoreError) {
      if (!failed) throw restoreError;
      console.error(
        '[j5] Otto-membership restore failed (journey failure reported above):',
        restoreError,
      );
    } finally {
      await restoreCtx.close();
    }
  }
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
  // Adam is the OTHER workspace admin: access requests reach him too, and
  // #232's bar is that HIS bell clears live when Olivia resolves one.
  const adam = await pageAs(browser, 'admin');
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

    await test.step('Adam’s bell shows the request too', async () => {
      // The other admin's page must be watching BEFORE the grant: the
      // point of #232 is that the delete reaches a page already open on
      // the row — a bell opened after the grant would prove nothing.
      await gotoHydrated(adam, '/legal/terms');
      await adam.getByTitle('Notifications').click();
      await expect(
        adam.locator('li').filter({ hasText: 'asked you to give Vic Viewer access' }),
      ).toBeVisible();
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

    await test.step('the request leaves both admins’ bells without a reload', async () => {
      // #232: notifications runs REPLICA IDENTITY FULL, so the DELETE
      // carries user_id and the inbox's per-viewer filter
      // (`user_id=eq.<me>`) delivers it in-session — the acting admin's
      // bell and the other admin's alike. The bar is "within a second";
      // the 1.5s window allows the local stack's propagation slack
      // without blessing a slow delivery. (At replica identity DEFAULT
      // the filtered DELETE was dropped and the row survived until a
      // reload — the workaround this replaced.) The clocks start at the
      // grant, so this runs before anything else.
      const gone = async (bell: Page) =>
        expect(
          bell.locator('li').filter({ hasText: 'asked you to give Vic Viewer access' }),
        ).toHaveCount(0, { timeout: 1_500 });
      await Promise.all([gone(page), gone(adam)]);
    });

    await test.step('Vic can now open the board', async () => {
      // The durable proof of the grant — it does not depend on any
      // page's realtime having delivered the resolution.
      await gotoHydrated(vic, `/b/${BOARDS.private}`);
      await expect(vic.getByRole('button', { name: 'Private', exact: true })).toBeVisible();
    });
  } catch (journeyError) {
    failed = true;
    throw journeyError;
  } finally {
    await mia.close();
    await vic.close();
    await adam.close();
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

/** Run SQL inside the stack's own Postgres container (the j0 restore
 *  pattern: Docker is a prerequisite wherever the stack runs, a local
 *  psql is not). */
function stackSql(...statements: string[]): void {
  const projectId =
    readFileSync('supabase/config.toml', 'utf8').match(/^project_id = "(.+)"$/m)?.[1] ?? '';
  if (!projectId) throw new Error('e2e: no project_id in supabase/config.toml');
  execFileSync(
    'docker',
    [
      'exec',
      `supabase_db_${projectId}`,
      'psql',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-q',
      ...statements.flatMap((sql) => ['-c', sql]),
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] },
  );
}

// #222: an invite is bound to the address it was sent to and expires.
// The journey invites Otto, ages the invite past its seven-day window
// straight in the database, and checks both refusals read as what they
// are: expired for the addressee, wrong-account (with the address
// masked) for anyone else holding the link. Neither acceptance has a
// side effect — the only seed change is the invite row itself.
test('an expired invite is refused — and only its addressee may accept', async ({
  page,
  browser,
}) => {
  let failed = false;
  let ottoCtx: BrowserContext | undefined;
  let miaCtx: BrowserContext | undefined;
  try {
    let acceptUrl = '';
    await test.step('the owner invites Otto', async () => {
      await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/members`);
      await page.getByPlaceholder('teammate@company.com').fill(ROLES.outsider.email);
      await page.getByRole('button', { name: 'Invite', exact: true }).click();
      const link = page.locator('input[readonly]');
      await expect(link).toBeVisible();
      acceptUrl = await link.inputValue();
    });

    // Age the invite past its window: the token is the URL's last
    // segment (32 hex chars — safe to inline into the statement).
    const token = acceptUrl.split('/invite/')[1];
    stackSql(
      `update public.workspace_invites set expires_at = now() - interval '1 hour' where token = '${token}'`,
    );

    ottoCtx = await browser.newContext({
      storageState: authFile('outsider'),
      serviceWorkers: 'block',
    });
    const otto = await ottoCtx.newPage();
    await test.step('Otto sees the expired state', async () => {
      await gotoHydrated(otto, acceptUrl);
      await expect(otto.getByText('Invite expired')).toBeVisible();
      await expect(otto.getByRole('alert')).toHaveText(
        'This invite has expired — ask an admin to resend it.',
      );
    });

    miaCtx = await browser.newContext({
      storageState: authFile('member'),
      serviceWorkers: 'block',
    });
    const mia = await miaCtx.newPage();
    await test.step('Mia sees the wrong-account state, address masked', async () => {
      await gotoHydrated(mia, acceptUrl);
      await expect(mia.getByText('Wrong account')).toBeVisible();
      await expect(mia.getByRole('alert')).toContainText('o***@example.test');
      // The wrong-account copy says what to do; the resend hint would
      // point the holder of the wrong link the wrong way (#222).
      await expect(
        mia.getByText('Ask an admin to resend it — links can be used only once.'),
      ).toHaveCount(0);
    });
  } catch (journeyError) {
    failed = true;
    throw journeyError;
  } finally {
    await ottoCtx?.close().catch(() => {});
    await miaCtx?.close().catch(() => {});
    // Restore the seed: this journey's invite (and any pending leftover
    // from the first journey — same workspace, same address) goes away,
    // exactly as the seed has it.
    try {
      stackSql(
        `delete from public.workspace_invites where workspace_id = '${WORKSPACE_ALPHA}' and email = '${ROLES.outsider.email}'`,
      );
    } catch (restoreError) {
      if (!failed) throw restoreError;
      console.error(
        '[j5] invite-row restore failed (journey failure reported above):',
        restoreError,
      );
    }
  }
});
