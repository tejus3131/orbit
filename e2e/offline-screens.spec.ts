// Card #255 part 1's journeys: what offline screens SHOW. The rule is
// that offline nothing looks broken, and whatever can't be done offline
// says so BEFORE the user starts — controls disable with a visible
// reason (never tooltip-only), an uncached board open says why with a
// way back (plus the quiet toast), and everything re-enables the moment
// the connection returns. Every journey loads online first, then drives
// the browser's own offline via context.setOffline — the app sees
// exactly what a dropped connection presents.
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from './support/test';

import { card, gotoHydrated, openHome, boardPanelsLoaded, BOARDS_PATH } from './support/board';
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
  const pane = page.getByRole('navigation', { name: 'Main' });
  // Both pages once online: this context has no worker to hold their code.
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/settings`);
  await expect(page.getByRole('button', { name: 'Delete this workspace…' })).toBeEnabled();
  await pane.getByRole('link', { name: 'People' }).click();
  await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();
  await ctx.setOffline(true);

  // Invites, roles, teams, allowlist, policy, danger zone — the whole
  // roster keeps rendering (cached), the controls explain themselves.
  await expect(page.getByPlaceholder('teammate@company.com')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeDisabled();
  await expect(page.getByLabel('Invite role')).toBeDisabled();
  await expect(page.getByRole('button', { name: '+ New team' })).toBeDisabled();
  await expect(page.getByText(NOTE).first()).toBeVisible();
  await pane.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('button', { name: 'Delete this workspace…' })).toBeDisabled();
  await expectNoLeakage(page);
  await pane.getByRole('link', { name: 'People' }).click();

  // The frame the network returns, the controls return.
  await ctx.setOffline(false);
  await expectReenabled(page.getByRole('button', { name: 'Invite', exact: true }));
  await expectReenabled(page.getByPlaceholder('teammate@company.com'));
  await ctx.close();
});

// ── search: offline it searches what is saved, and says so ────────────────

test('offline search finds saved cards and says so', async ({ browser }) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  // A visit saves the board; search then answers from it.
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/b/${BOARDS.roadmap}`);
  await expect(page.getByText('Seed card 1', { exact: true })).toBeVisible();
  await gotoHydrated(page, '/search');
  const box = page.getByRole('searchbox', { name: 'Search cards' });
  await expect(page.getByRole('list', { name: 'Results' })).toBeVisible();
  await ctx.setOffline(true);

  await expect(page.getByText('Offline: searching the cards saved on this device.')).toBeVisible();
  await box.fill('board:Roadmap Seed card 1');
  await expect(
    page
      .getByRole('list', { name: 'Results' })
      .getByRole('link', { name: /Seed card 1 / })
      .first(),
  ).toBeVisible();
  await expectNoLeakage(page);

  await ctx.setOffline(false);
  await ctx.close();
});

// ── the profile: account-level controls wait, the page stays ──────────────

test('offline profile disables account controls with the reason, and re-enables', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  await gotoHydrated(page, '/home/profile');
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await ctx.setOffline(true);

  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  const section = (name: string) =>
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();
  await section('Your data');
  await expect(page.getByRole('button', { name: 'Delete account…' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Export my data' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(page.getByText(NOTE).first()).toBeVisible();
  await expectNoLeakage(page);

  await ctx.setOffline(false);
  await section('Profile');
  await expectReenabled(page.getByRole('button', { name: 'Save changes' }));
  await ctx.close();
});

// ── a visited connection opens offline from its saved copy ────────────

test('offline open of a visited connection renders the saved copy; reconnect refreshes', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  // Mia's seeded legacy token (supabase/seed.sql: "seed: legacy unscoped").
  const token = '5eed0000-0000-4000-8007-000000000001';
  // Load the connection online first: the route chunk warms (an offline
  // first hop is the chunk-import failure, case 2's arm — not this gate)
  // and the offline wrappers save the detail and the workspace choices.
  await gotoHydrated(page, '/home/agents');
  await page.locator(`a[href="/home/agents/${token}"]`).click();
  await expect(page.getByRole('heading', { name: 'seed: legacy unscoped' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();

  // Offline, the SAVED copy opens (#261): the page renders with its
  // changes disabled and the reason shown — never a blank page, and no
  // gate for a page this device has seen.
  await ctx.setOffline(true);
  await page.locator(`a[href="/home/agents/${token}"]`).click();

  await expect(page.getByRole('heading', { name: 'seed: legacy unscoped' })).toBeVisible();
  await expect(page.getByLabel('Connection name')).toBeDisabled();
  await expect(page.getByText(NOTE).first()).toBeVisible();
  await expect(page.getByText("You're offline — can't open this connection")).toBeHidden();
  await expectNoLeakage(page);

  // Reconnect: the controls re-enable in place — no retry needed.
  await ctx.setOffline(false);
  await expect(page.getByLabel('Connection name')).toBeEnabled({ timeout: 20_000 });
  await ctx.close();
});

// ── a cached board's settings: access says why, board writing keeps working ─

test('offline board settings are read only, access controls included', async ({ browser }) => {
  const ctx = await context(browser, 'owner');
  const page = await ctx.newPage();
  await openHome(page);
  await page.locator(`a[href$="/b/${BOARDS.roadmap}"]`).first().click();
  await page.locator('section[data-column]').first().waitFor({ state: 'visible', timeout: 15_000 });
  await boardPanelsLoaded(page);
  await ctx.setOffline(true);

  // The settings drawer opens from cache: access and delegation disable
  // with the why, the retire section states its precondition (Roadmap
  // has open cards), and the board's own writing is read only too
  // (ADR-0026).
  await page.getByTitle('Board settings — name, description, member access').click();
  await expect(page.getByText('Access on this board')).toBeVisible();
  await expect(page.getByRole('button', { name: 'None', exact: true }).first()).toBeDisabled();
  // #268 — delete became retire. Roadmap still has open cards, so the
  // section's honest offline state is its precondition message: there
  // is no control to disable — nothing retires an unsettled board.
  await expect(page.getByText('Retire this board')).toBeVisible();
  await expect(page.getByText(/retires only when none of its cards is still open/)).toBeVisible();
  await expect(page.getByText(NOTE).first()).toBeVisible();

  const details = page.getByText('Details', { exact: true }).locator('xpath=ancestor::section[1]');
  await expect(details.locator('input')).toHaveCount(0);

  await ctx.setOffline(false);
  await expectReenabled(page.getByRole('button', { name: 'None', exact: true }).first());
  await expect(details.locator('input').first()).toBeEnabled();
  await ctx.close();
});

// ── a board link, offline: unsaved boards stay closed ─────────────────────

test('offline, clicking a board that was never opened says so and stays put', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member');
  const page = await ctx.newPage();
  const link = (id: string) => page.locator(`a[href$="/b/${id}"]`).first();
  // Roadmap is opened (saved on the device), Announcements only listed.
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(card(page, 'Seed card 1')).toBeVisible();
  await openHome(page);
  await expect(link(BOARDS.announcements)).toBeVisible();
  await ctx.setOffline(true);
  await expect(page.getByText('Offline — read only until you reconnect')).toBeVisible();

  await link(BOARDS.announcements).click();
  await expect(page.getByText(BOARD_TOAST)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(BOARDS_PATH);

  await link(BOARDS.roadmap).click();
  await expect(card(page, 'Seed card 1')).toBeVisible();
  await expectNoLeakage(page);

  // Back online, the other board opens like any other.
  await ctx.setOffline(false);
  await expect(page.getByText('Offline — read only until you reconnect')).toBeHidden({
    timeout: 20_000,
  });
  await page.getByTitle('All boards').click();
  await link(BOARDS.announcements).click();
  await expect(page.locator('section[data-column]').first()).toBeVisible();
  await ctx.close();
});

// ── tags: an unknown count is not zero ───────────────────────────────────

test('offline tags page hides card counts it cannot know, and loads them on reconnect', async ({
  browser,
}) => {
  const ctx = await context(browser, 'owner');
  const page = await ctx.newPage();
  const counts = page.getByText(/^\d+ cards?$/);
  // Online first: the counts show, and both route chunks are loaded.
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/tags`);
  await expect(counts.first()).toBeVisible();
  await page.getByRole('link', { name: 'Members →' }).click();
  await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();

  await ctx.setOffline(true);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Tags' })).toBeVisible();
  await expect(page.getByText('#perf')).toBeVisible();
  await expect(counts).toHaveCount(0);
  await expectNoLeakage(page);

  await ctx.setOffline(false);
  await expect(counts.first()).toBeVisible({ timeout: 30_000 });
  await ctx.close();
});
