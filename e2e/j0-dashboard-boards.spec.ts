// J0: the dashboard's open paths (#234) — a person must see their boards
// the moment `/` paints, with no navigation anywhere first. Three ways
// they land there:
//   * a signed-in reload — a full page load of `/`
//   * the magic-link landing — a full load through /auth/confirm
//   * the passkey ceremony — a client-side navigation from /auth
// The first two are full loads, which is where the #234 bug lived: the
// sync engine's outbox effect was created client-only, so its hydration
// id was never reserved server-side and every key after it shifted —
// the whole dashboard hydrated detached (a frozen SSR copy: "No
// boards", dead buttons). The journeys hold the family to account:
//   * boards visible straight from the open — no empty state, no
//     navigate-away-and-back
//   * exactly ONE <main> (the duplicate-main shape, #229)
//   * no uncaught page errors
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { expect, test, type Page } from './support/test';
import { holdFor } from './support/quiet';

import { gotoHydrated, BOARDS_PATH, openFromHome } from './support/board';
import { signInWithMagicLink } from './support/auth';
import { localStack } from './support/stack';
import { BOARDS, ROLES, USERS, WORKSPACE_ALPHA, authFile } from './support/seed';
import { sayYes } from './support/confirm';

const EMPTY_TEXT = 'No boards in this workspace yet';

/** Collect uncaught page errors; assert on them at journey's end. */
function trackPageErrors(page: Page): () => string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error?.message ?? error)));
  return () => errors;
}

/** Collect console.error messages; assert on them at journey's end.
 *  #231's lesson: the ingest throw was uncaught but never a pageerror —
 *  it surfaced only as a console error while the board silently froze.
 *  Every allowlist entry needs the reason it is benign; an entry without
 *  one is a bug being waved through. */
function trackConsoleErrors(page: Page): () => string[] {
  const allowlist = [
    // Playwright blocks service workers by config (serviceWorkers:
    // 'block'), and some Chromium versions log the blocked registration
    // as a console error. The SW never registers in e2e — by design.
    /Service Worker registration blocked by Playwright/,
  ];
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (allowlist.some((pattern) => pattern.test(text))) return;
    errors.push(text);
  });
  return () => errors;
}

/** The device's workspace choice, as `switchWorkspace` would have set it —
 *  the ob_ws cookie is what makes a workspace current (no server state). */
async function choseWorkspace(page: Page, workspaceId: string): Promise<void> {
  await page
    .context()
    .addCookies([
      { name: 'ob_ws', value: workspaceId, url: 'http://localhost:3000', sameSite: 'Lax' },
    ]);
}

/** Restore the seed after the passkey journey. Passkey credentials live
 *  in `auth.webauthn_credentials` (migration 0010) — NOT the MFA
 *  factors the admin API lists, and the product has no remove flow —
 *  so the cleanup goes through the stack's own Postgres container
 *  (Docker is a prerequisite wherever the stack runs; a local `psql`
 *  is not) and re-derives `accounts.has_passkey` exactly the way the
 *  0010 trigger does. The journey starts from the seeded no-passkey
 *  state — the add-a-passkey prompt only appears for an account without
 *  one — so the verify is strict: a dirty seed fails loudly instead of
 *  poisoning the next run. */
async function restoreSeedPasskeys(): Promise<void> {
  const { apiUrl, secretKey } = localStack();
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
      '-c',
      `delete from auth.webauthn_credentials where user_id = '${USERS.mia}'`,
      '-c',
      `update public.accounts set has_passkey = exists (select 1 from auth.webauthn_credentials where user_id = '${USERS.mia}') where id = '${USERS.mia}'`,
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] },
  );
  const res = await fetch(`${apiUrl}/rest/v1/accounts?id=eq.${USERS.mia}&select=has_passkey`, {
    headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` },
  });
  const rows = (await res.json()) as { has_passkey: boolean }[];
  if (rows[0]?.has_passkey) {
    throw new Error('passkey cleanup failed — Mia still has a passkey; the seed is dirty');
  }
}

test('a signed-in reload of / lists the boards without navigating away @smoke', async ({
  browser,
}) => {
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const pageErrors = trackPageErrors(page);
  await choseWorkspace(page, WORKSPACE_ALPHA);

  await gotoHydrated(page, BOARDS_PATH);
  // The owner sees every Alpha board, straight from the open.
  await expect(page.locator('[data-boards]').getByRole('link', { name: 'Roadmap' })).toBeVisible();
  await expect(
    page.locator('[data-boards]').getByRole('link', { name: 'Announcements' }),
  ).toBeVisible();
  // The empty state may not paint for a workspace WITH boards — that is
  // the list rendering before the stream answered (#234).
  await expect(page.getByText(EMPTY_TEXT)).toHaveCount(0);
  // One app root: a detached client copy appended beside the adopted SSR
  // one (#229's shape) must stay dead.
  await expect(page.locator('main')).toHaveCount(1);
  expect(pageErrors(), 'no uncaught errors on the dashboard').toEqual([]);
  await context.close();
});

test('a magic-link sign-in lands on a dashboard that already lists the boards @smoke', async ({
  browser,
}) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const pageErrors = trackPageErrors(page);
  // The device already chose its workspace; the one-time link doesn't.
  await choseWorkspace(page, WORKSPACE_ALPHA);

  await signInWithMagicLink(page, ROLES.viewer.email);
  await expect(page).toHaveURL('/home');
  await openFromHome(page, 'Seed Alpha');
  // Vic sees the boards he has access to — no reload, no detour.
  await expect(page.locator('[data-boards]').getByRole('link', { name: 'Roadmap' })).toBeVisible();
  await expect(page.getByText(EMPTY_TEXT)).toHaveCount(0);
  await expect(page.locator('main')).toHaveCount(1);
  expect(pageErrors(), 'no uncaught errors after the magic-link landing').toEqual([]);
  await context.close();
});

test('passkey sign-in lists the boards without a reload', async ({ browser }) => {
  test.skip(
    !['chromium', 'chrome', 'msedge'].includes(browser.browserType().name()),
    'the WebAuthn ceremony needs Chromium’s virtual authenticator',
  );
  await restoreSeedPasskeys(); // a leftover passkey would skip registration
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const pageErrors = trackPageErrors(page);
  await choseWorkspace(page, WORKSPACE_ALPHA);

  // The virtual authenticator: auto-approves every ceremony, verified.
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  let failed = false;
  try {
    // Register: sign in with the one-time link, then add the passkey from
    // the dashboard's own prompt (the fresh-account flow).
    await signInWithMagicLink(page, ROLES.member.email);
    await expect(page).toHaveURL('/home');
    const promptCard = page.getByText('Sign in faster next time');
    const addPasskey = page.getByRole('button', { name: 'Add passkey', exact: true });
    await expect(addPasskey).toBeVisible();
    await addPasskey.click();
    // Success unmounts the whole prompt (done() + has_passkey flip) —
    // assert on the CARD, not the button: while the ceremony runs the
    // button's label changes to "Waiting for your device…", which would
    // make a button-locator vacuously "hidden" mid-flight.
    await expect(promptCard).toBeHidden({ timeout: 20_000 });
    // The flag flipped in Postgres and round-tripped through `me`: the
    // user menu no longer offers to add a passkey.
    await page.getByRole('button', { name: ROLES.member.name }).click();
    await expect(page.getByRole('menuitem', { name: 'Add a passkey' })).toHaveCount(0);
    expect(pageErrors(), 'registration is clean').toEqual([]);

    // Sign the context out through the app's own sign-out action. It is
    // local scope (#238): it ends only THIS device's session, so the
    // setup project's storageState — the sessions j2/j4/j5 ride for the
    // rest of the suite — stays valid. (Before #238 the app's sign-out
    // was global — it revoked every member session, observed as
    // session_not_found 403s and signed-out journeys mid-suite — so this
    // journey cleared cookies instead of using it.) The passkey ceremony
    // is what the journey measures, not the sign-out.
    await page.keyboard.press('Escape'); // close the still-open menu (no-op if shut)
    await page.getByRole('button', { name: ROLES.member.name }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await sayYes(page, 'Sign out');
    // The nav's Sign in link (the landing page has one too) — the
    // signed-out proof.
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Sign in' })).toBeVisible();
    await choseWorkspace(page, WORKSPACE_ALPHA);

    await gotoHydrated(page, '/auth');
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await expect(page).toHaveURL('/home');
    await openFromHome(page, 'Seed Alpha');
    // The landing must list the boards straight away — no reload needed.
    await expect(
      page.locator('[data-boards]').getByRole('link', { name: 'Roadmap' }),
    ).toBeVisible();
    await expect(page.getByText(EMPTY_TEXT)).toHaveCount(0);
    await expect(page.locator('main')).toHaveCount(1);
    expect(pageErrors(), 'no uncaught errors after the passkey landing').toEqual([]);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    await context.close();
    // Restore the seed even when the journey fails mid-way (the j5 rule).
    // Strict on success (a dirty seed must surface), quiet on failure
    // (the real error is already being reported).
    if (failed) await restoreSeedPasskeys().catch(() => {});
    else await restoreSeedPasskeys();
  }
});

test('a warm reload paints the boards and never the empty state', async ({ browser }) => {
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await choseWorkspace(page, WORKSPACE_ALPHA);

  // The first open fills the per-user cache; the warm open may paint from
  // it while the live channel revalidates — but the empty state may never
  // appear in either window (#234's warm-open contract).
  await gotoHydrated(page, BOARDS_PATH);
  await expect(page.locator('[data-boards]').getByRole('link', { name: 'Roadmap' })).toBeVisible();
  await gotoHydrated(page, BOARDS_PATH);
  await expect(page.locator('[data-boards]').getByRole('link', { name: 'Roadmap' })).toBeVisible();
  await expect(page.getByText(EMPTY_TEXT)).toHaveCount(0);
  await expect(page.locator('main')).toHaveCount(1);
  await context.close();
});

test('a full load of a board route mounts exactly one <main>', async ({ browser }) => {
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const pageErrors = trackPageErrors(page);
  const consoleErrors = trackConsoleErrors(page);

  // The board route's engine runs the same outbox effect the dashboard's
  // does — before #234 its hydration id shifted too, and the route
  // mounted a second, dead <main> beside the SSR one (#229).
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(page.locator('main')).toHaveCount(1);
  await expect(page.locator('article[data-card]').first()).toBeVisible();
  // Let the live channel join and the first revalidate land: #231's
  // throw fired on a snapshot emission, not on first paint, and it was
  // never a pageerror — the console assertion is what catches it.
  await holdFor(page, 2_000);
  expect(pageErrors(), 'no uncaught errors on the board route').toEqual([]);
  expect(consoleErrors(), 'no console errors on the board route (#231)').toEqual([]);
  await context.close();
});
