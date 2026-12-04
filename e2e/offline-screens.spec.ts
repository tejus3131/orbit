// Card #255 part 1's journeys: what offline screens SHOW. The rule is
// that offline nothing looks broken, and whatever can't be done offline
// says so BEFORE the user starts — controls disable with a visible
// reason (never tooltip-only), an uncached board open says why with a
// way back (plus the quiet toast), and everything re-enables the moment
// the connection returns. Every journey loads online first (identity
// work pending: an offline reload forgets the session), then drives the
// browser's own offline via context.setOffline — the app sees exactly
// what a dropped connection presents.
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { gotoHydrated, openHome } from './support/board';
import { authFile, BOARDS, WORKSPACE_ALPHA } from './support/seed';

/** The shared "disabled, and why" note (src/components/OfflineNote). */
const NOTE = 'Offline — needs a connection';
/** The quiet toast an uncached board open fires (OfflineToast). */
const BOARD_TOAST = "You're offline — can't open this board";
/** Nothing a network failure could legitimately print. */
const LEAKAGE = /TypeError|Failed to fetch|Load failed|Uncaught Client Exception/i;

/** The device's workspace choice (j0's pattern): Alpha current. */
async function choseWorkspace(context: BrowserContext): Promise<void> {
  await context.addCookies([
    { name: 'ob_ws', value: WORKSPACE_ALPHA, url: 'http://localhost:3000', sameSite: 'Lax' },
  ]);
}

/** A fresh signed-in context (no service worker: these journeys click
 *  client-side, so a warm route chunk is all the shell they need). */
async function context(browser: Browser, role: 'owner' | 'member'): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    storageState: authFile(role),
    serviceWorkers: 'block',
  });
  await choseWorkspace(ctx);
  return ctx;
}

async function expectNoLeakage(page: Page): Promise<void> {
  const body = await page.evaluate(() => document.body.innerText);
  expect(body, 'no raw transport or crash text').not.toMatch(LEAKAGE);
}

/** The connectivity verdict's recovery budget: back online the poll
 *  re-reads the signals and one heartbeat confirms the origin, so the
 *  controls re-enable within a few seconds (lib/offline-state.ts). */
async function expectReenabled(locator: Locator): Promise<void> {
  await expect(locator).toBeEnabled({ timeout: 20_000 });
}

// ── the members page: every server-bound control says why ────────────────

test('offline members page disables its controls with the reason, and re-enables', async ({
  browser,
}) => {
  const ctx = await context(browser, 'owner');
  const page = await ctx.newPage();
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/members`);
  await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();
  await ctx.setOffline(true);

  // Invites, roles, teams, allowlist, policy, danger zone — the whole
  // roster keeps rendering (cached), the controls explain themselves.
  await expect(page.getByPlaceholder('teammate@company.com')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeDisabled();
  await expect(page.getByLabel('Invite role')).toBeDisabled();
  await expect(page.getByRole('button', { name: '+ New team' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Delete this workspace…' })).toBeDisabled();
  await expect(page.getByText(NOTE).first()).toBeVisible();
  await expectNoLeakage(page);

  // The frame the network returns, the controls return.
  await ctx.setOffline(false);
  await expectReenabled(page.getByRole('button', { name: 'Invite', exact: true }));
  await expectReenabled(page.getByPlaceholder('teammate@company.com'));
  await ctx.close();
});

// ── search: the input itself states its condition ─────────────────────────

test('offline search disables its input with a clear reason, and re-enables', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  await gotoHydrated(page, '/search');
  await expect(page.getByPlaceholder('Search title, description, or #number…')).toBeEnabled();
  await ctx.setOffline(true);

  await expect(page.getByPlaceholder('Search title, description, or #number…')).toBeDisabled();
  await expect(page.getByText('Search needs a connection')).toBeVisible();
  await expectNoLeakage(page);

  await ctx.setOffline(false);
  await expectReenabled(page.getByPlaceholder('Search title, description, or #number…'));
  await ctx.close();
});

// ── the profile: account-level controls wait, the page stays ──────────────

test('offline profile disables account controls with the reason, and re-enables', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  await gotoHydrated(page, '/profile');
  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible();
  await ctx.setOffline(true);

  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Delete account…' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Export my data' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(page.getByText(NOTE).first()).toBeVisible();
  await expectNoLeakage(page);

  await ctx.setOffline(false);
  await expectReenabled(page.getByRole('button', { name: 'Save changes' }));
  await ctx.close();
});

// ── an uncached board open: the calm page, the toast, the way back ────────

test('offline open of an unopened board shows the why + toast, and loads on reconnect', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  await openHome(page);
  // Open one board online: the route chunk is warm, this board cached.
  await page.locator(`a[href="/b/${BOARDS.roadmap}"]`).first().click();
  await page.locator('section[data-column]').first().waitFor({ state: 'visible', timeout: 15_000 });
  await page.getByTitle('All boards').click();
  await expect(page.getByRole('button', { name: '+ New board' })).toBeVisible();

  // Offline, a board this device never opened can't load — the app
  // says so before the engine starts, and stays calm.
  await ctx.setOffline(true);
  await page.locator(`a[href="/b/${BOARDS.announcements}"]`).first().click();

  await expect(page.getByText(BOARD_TOAST)).toBeVisible();
  await expect(page.getByText("You're offline", { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to your boards' })).toBeVisible();
  await expectNoLeakage(page);

  // The moment the connection returns, the gate lifts and the board
  // loads on its own — no manual retry. (The toast dismisses on its own
  // five-second timer, so its visibility ends is not asserted here.)
  await ctx.setOffline(false);
  await page.locator('section[data-column]').first().waitFor({ state: 'visible', timeout: 25_000 });
  await ctx.close();
});

// ── an uncached connection open: nothing of it is ever cached ────────────

test('offline open of a connection shows the why + toast, and loads on reconnect', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  // Mia's seeded legacy token (supabase/seed.sql: "seed: legacy unscoped").
  const token = '5eed0000-0000-4000-8007-000000000001';
  // Load the connection online first: the route chunk warms (an offline
  // first hop is the chunk-import failure, case 2's arm — not this gate).
  await gotoHydrated(page, '/profile');
  await page.locator(`a[href="/connection/${token}"]`).click();
  await expect(page.getByRole('heading', { name: 'seed: legacy unscoped' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible();

  // Offline, nothing of a connection is on this device: the gate says so
  // on arrival — never the blank page the swallowed fetch used to leave.
  await ctx.setOffline(true);
  await page.locator(`a[href="/connection/${token}"]`).click();

  await expect(page.getByText("You're offline — can't open this connection")).toBeVisible();
  await expect(page.getByText("You're offline", { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to your profile' })).toBeVisible();
  await expectNoLeakage(page);

  // Reconnect: the gate lifts and the load re-runs on its own — no retry
  // needed, the page fills itself in.
  await ctx.setOffline(false);
  await expect(page.getByRole('heading', { name: 'seed: legacy unscoped' })).toBeVisible({
    timeout: 20_000,
  });
  await ctx.close();
});

// ── a cached board's settings: access says why, board writing keeps working ─

test('offline board settings disable access controls but keep board writing enabled', async ({
  browser,
}) => {
  const ctx = await context(browser, 'owner');
  const page = await ctx.newPage();
  await openHome(page);
  await page.locator(`a[href="/b/${BOARDS.roadmap}"]`).first().click();
  await page.locator('section[data-column]').first().waitFor({ state: 'visible', timeout: 15_000 });
  await ctx.setOffline(true);

  // The settings drawer opens from cache: access/delegation/delete are
  // server ops and disable with the why — but the board's own writing
  // (its name, its lists, its cards) queues in the outbox and stays
  // enabled (#255's line: never disable board writing).
  await page.getByTitle('Board settings — name, description, member access').click();
  await expect(page.getByText('Access on this board')).toBeVisible();
  await expect(page.getByRole('button', { name: 'None', exact: true }).first()).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Delete this board' })).toBeDisabled();
  await expect(page.getByText(NOTE).first()).toBeVisible();

  // The name field in the Details section keeps its value editable.
  const details = page.getByText('Details', { exact: true }).locator('xpath=ancestor::section[1]');
  await expect(details.locator('input').first()).toBeEnabled();

  await ctx.setOffline(false);
  await expectReenabled(page.getByRole('button', { name: 'None', exact: true }).first());
  await ctx.close();
});
