// The offline contract's journeys: a network failure must surface as
// "You're offline" — never as a signed-out face, a crash, a generic
// 500/"Something went wrong", or the fetch layer's raw error text —
// and offline navigation paints from cache or shows the offline page.
// One shared classifier (src/lib/errors/network.ts) decides "this is
// the network's word" for every surface; these journeys hold each of
// the six reported cases to that bar, driving the browser's own
// offline (context.setOffline — no route interception, the app sees
// the condition exactly as a dropped connection presents it).
//
// The service-worker journeys (cases 1, 2b, 2c, 3) opt in per context
// (`serviceWorkers: 'allow'`): the config blocks SWs globally because a
// cached shell would leak across tests, but offline NAVIGATION is the
// one journey that needs the real thing — the SW's precache + fallback
// is the surface under test. They also prove the worker installs at
// all: `/_shell` must answer (src/server/shell.ts) or the precache's
// addAll fails and the app runs with no service worker.
import { expect, test, type Browser, type BrowserContext, type Page } from './support/test';

import { BOARDS_PATH, boardListSaved, openHome, workspaceCrumb } from './support/board';
import { authFile, BOARDS, WORKSPACE_ALPHA } from './support/seed';

/** The shared verdict every surface must show — the offline page's
 *  title, the panel reason, the toast's prefix. */
const OFFLINE = "You're offline";
/** The crash face the framework's outermost boundary renders — the
 *  bug these journeys exist to prevent. */
const CRASH = 'Uncaught Client Exception';
/** The old misclassification of a failed route-chunk fetch. */
const GENERIC_500 = 'Something broke on our side';

/** The device's workspace choice (j0's pattern): the ob_ws cookie makes
 *  Alpha current so the dashboard lists its boards. */
async function choseWorkspace(context: BrowserContext): Promise<void> {
  await context.addCookies([
    { name: 'ob_ws', value: WORKSPACE_ALPHA, url: 'http://localhost:3000', sameSite: 'Lax' },
  ]);
}

/** A fresh signed-in context — the journey owns its network condition
 *  and its service-worker policy. */
async function context(
  browser: Browser,
  role: 'owner' | 'member',
  withSw: boolean,
): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    storageState: authFile(role),
    serviceWorkers: withSw ? 'allow' : 'block',
  });
  await choseWorkspace(ctx);
  return ctx;
}

/** Warm the service worker: wait for install + activation, then reload
 *  so the page comes under its control (a page that loaded before
 *  activation never does — the worker never claims). */
async function warmServiceWorker(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          return reg?.active?.state === 'activated';
        }),
      { timeout: 25_000 },
    )
    .toBe(true);
  // Under a loaded suite the first reload can start before the browser
  // hands the page to the new worker: reload until it does.
  await expect(async () => {
    await page.reload();
    await openHome(page);
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  }).toPass({ timeout: 30_000 });
}

/** Nothing a network failure could ever legitimately print. */
async function expectNoTransportLeakage(page: Page): Promise<void> {
  const body = await page.evaluate(() => document.body.innerText);
  expect(body, 'no raw transport text').not.toMatch(/TypeError|Failed to fetch|Load failed/i);
  expect(body, 'no framework crash face').not.toContain(CRASH);
}

// ── case 1: an offline reload paints saved data, never a signed-out face ───

test('offline reload of the dashboard paints saved data, not the offline page', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member', true);
  const page = await ctx.newPage();
  await openHome(page);
  await warmServiceWorker(page);
  await boardListSaved(page);
  await ctx.setOffline(true);
  await page.goto(BOARDS_PATH).catch(() => {
    // A controlled page answers from the SW; a throw here means the
    // shell fallback failed and the assertions below must fail.
  });

  // #254's offline contract: the identity and workspace reads answer
  // from the saved copies, the boards list from the cache — signed-in
  // saved content, never the offline page (that is the nothing-saved
  // face now) and never the hero's signed-out invitation.
  await expect(
    page.locator(`a[href$="/b/${BOARDS.roadmap}"]`).first(),
    'the saved boards list paints',
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(OFFLINE, { exact: true })).toBeHidden();
  await expect(page.getByText('Sign in with a passkey or a one-time email link')).toBeHidden();
  await expectNoTransportLeakage(page);
  await ctx.close();
});

// ── case 2: an unsaved board does not open offline ───────────────────────────

test('offline click on a never-opened board stays put and says why', async ({ browser }) => {
  const ctx = await context(browser, 'member', false);
  const page = await ctx.newPage();
  await openHome(page);
  // The live list must have painted first: hydration lands before the
  // list answers, and a device that drops before then has no list and
  // no link to click — the 60 s click timeout under CI load (#320).
  const roadmap = page.locator(`a[href$="/b/${BOARDS.roadmap}"]`).first();
  await expect(roadmap).toBeVisible();
  await ctx.setOffline(true);
  await expect(page.getByText('Offline — read only until you reconnect')).toBeVisible();
  await roadmap.click();

  // #255 — nothing of this board is saved, so it does not open.
  await expect(page.getByText("You're offline — can't open this board")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(BOARDS_PATH);
  await expect(page.getByText(GENERIC_500)).toBeHidden();
  await expectNoTransportLeakage(page);
  await ctx.close();
});

test('offline board open (full load, SW shell) stays signed-in and names the condition', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member', true);
  const page = await ctx.newPage();
  await openHome(page);
  await warmServiceWorker(page);
  await ctx.setOffline(true);
  // A board this device holds nothing about, reached by its URL (real
  // boards are saved ahead of time, #259): the shell hydrates, the
  // identity answers from the saved copy (#254), and the board route
  // says why it cannot show this one (#255).
  await page.goto('/b/00000000-0000-4000-8000-000000000000').catch(() => {});

  expect(page.url(), 'the SW answered, not the browser error page').toContain('localhost:3000');
  await expect(page.getByText(OFFLINE, { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('link', { name: 'Back to Home' })).toBeVisible();
  await expect(page.locator('[data-you-menu]').and(page.getByTitle('Mia Member'))).toBeVisible();
  await expectNoTransportLeakage(page);
  await ctx.close();
});

test('offline board open (SW + warm session) paints the board from cache', async ({ browser }) => {
  const ctx = await context(browser, 'member', true);
  const page = await ctx.newPage();
  await openHome(page);
  await warmServiceWorker(page);
  // Open the board while online — the entity store (and the route
  // chunk) must be warm; "boards you've already opened keep working"
  // is the offline contract this arm holds.
  await page.locator(`a[href$="/b/${BOARDS.roadmap}"]`).first().click();
  await page.locator('section[data-column]').first().waitFor({ state: 'visible', timeout: 15_000 });
  await workspaceCrumb(page).click();
  await expect(page.getByRole('button', { name: '+ New board' })).toBeVisible();
  await ctx.setOffline(true);
  await page.locator(`a[href$="/b/${BOARDS.roadmap}"]`).first().click();

  // The client-side hop needs no network: the chunk is cached and the
  // entity store rehydrates the board, the offline chip states the
  // condition — no crash, no status page.
  await page.locator('section[data-column]').first().waitFor({ state: 'visible', timeout: 15_000 });
  await expect(page.getByText('Offline', { exact: true })).toBeVisible();
  await expectNoTransportLeakage(page);
  await ctx.close();
});

// ── case 3: the profile, offline ───────────────────────────────────────────

test('offline reload of the profile paints the saved profile, not a failure', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member', true);
  const page = await ctx.newPage();
  // Warm the route and the worker while online.
  await page.goto('/home/profile');
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await warmServiceWorker(page);
  await ctx.setOffline(true);
  await page.goto('/home/profile').catch(() => {});

  // #254: the identity and tokens reads answer from the saved copies —
  // the profile paints signed-in, not as the offline page.
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('member@example.test')).toBeVisible();
  await expect(page.getByText(OFFLINE, { exact: true })).toBeHidden();
  await expectNoTransportLeakage(page);
  await ctx.close();
});

// ── case 4: an offline workspace create is disabled with the reason ──────

test('offline workspace create is disabled with the reason, never the raw fetch error', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member', false);
  const page = await ctx.newPage();
  await openHome(page);
  // The form for a new workspace, filled while online — then the
  // connection drops mid-fill (#261). A workspace create is a direct
  // server write that can never queue, so Create states its condition
  // BEFORE the click — disabled, with the reason — instead of a submit
  // left to fail (#255's members-setting treatment).
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await page.getByRole('button', { name: 'New workspace' }).click();
  await page.getByRole('textbox', { name: 'Workspace name' }).fill('Offline WS');
  await ctx.setOffline(true);

  await expect(page.getByRole('button', { name: 'Create workspace' })).toBeDisabled();
  await expect(page.getByText('Creating a workspace needs a connection')).toBeVisible();
  await expectNoTransportLeakage(page);
  await ctx.close();
});

// ── case 5: an offline settings change is disabled with the reason ────────

test('offline members setting is disabled with the reason, never a failed click', async ({
  browser,
}) => {
  const ctx = await context(browser, 'owner', false);
  const page = await ctx.newPage();
  await page.goto(`/w/${WORKSPACE_ALPHA}/settings`);
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await ctx.setOffline(true);
  // #255 — the board-creation policy (an owners-only setting whose save
  // can never queue, ADR-0022) now states its condition BEFORE the
  // click: disabled, with the shared reason beside it — instead of
  // failing after a click it could never serve.
  await expect(page.getByRole('radio', { name: 'Everyone' })).toBeDisabled();
  await expect(page.getByText('Offline — needs a connection').first()).toBeVisible();
  await expectNoTransportLeakage(page);
  await ctx.close();
});

// ── case 6: an offline board create is refused, and says so ─────────

test('offline board create is refused with the reason, and nothing is queued', async ({
  browser,
}) => {
  const ctx = await context(browser, 'member', false);
  const page = await ctx.newPage();
  await openHome(page);
  await page.getByRole('button', { name: '+ New board' }).click();
  await page.getByPlaceholder('Q4 launch, Bug triage…').fill('Offline board');
  await ctx.setOffline(true);
  await page.getByRole('button', { name: 'Create board' }).click();

  // The dialog was already open when the connection went (ADR-0026).
  await expect(
    page.getByText("You're offline — you can read, but not change anything yet"),
  ).toBeVisible();
  await expect(page.getByText('Offline board', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/the change was not saved/)).toBeHidden();
  await expectNoTransportLeakage(page);
  await ctx.close();
});
