// #148's lie-fi journeys: on a network that never answers — the
// connection is up, the browser still says "online", no request ever
// gets a reply — a navigation to an app route is answered by the
// precached shell within the 3 s budget instead of hanging, and the
// wrapped reads' own budget lands the saved data a moment after. The
// excluded surfaces keep waiting on the network: a hanging sign-in
// surfaces the browser's honest wait, never a shell masking a
// ceremony in flight, and a recovering hop still gets the server's
// real sign-in page.
//
// Lie-fi is driven the way it presents itself to the app: a route
// handler that never fulfils (every request paused mid-hop), not the
// browser's instant offline verdict — the real emitted worker runs
// (`serviceWorkers: 'allow'`, the production build), so the journeys
// prove the sw.js the build ships. The service worker's own fetches
// are intercepted too (Chromium pauses them on the worker's session),
// which is exactly the hanging hop the budget must survive. Two
// consequences shape the waits: a hang is not an error, so
// subresources never settle and `load` never fires (the offline
// journeys' `gotoHydrated` would wait forever) — the hung navigation
// is awaited to its COMMIT, the moment the SW answers — and a request
// paused by the route resumes on `unroute`, which is how the
// recovering-hop legs run.
import { expect, test, type Browser, type BrowserContext, type Page } from './support/test';
import { holdFor } from './support/quiet';

import { boardListSaved, column, gotoHydrated, openHome, BOARDS_PATH } from './support/board';
import { authFile, BOARDS, ROLES, WORKSPACE_ALPHA } from './support/seed';

/** The device's workspace choice (j0's pattern): the ob_ws cookie makes
 *  Alpha current so the dashboard lists its boards. */
async function choseWorkspace(context: BrowserContext): Promise<void> {
  await context.addCookies([
    { name: 'ob_ws', value: WORKSPACE_ALPHA, url: 'http://localhost:3000', sameSite: 'Lax' },
  ]);
}

/** A signed-in context that allows the service worker — the lie-fi
 *  navigation needs its shell fallback. */
async function memberContext(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    storageState: authFile('member'),
    serviceWorkers: 'allow',
  });
  await choseWorkspace(ctx);
  return ctx;
}

/** Warm the service worker: wait for install + activation, then reload
 *  so the page comes under its control (a page that loaded before
 *  activation never does). */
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
  await expect(async () => {
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  }).toPass({ timeout: 30_000 });
}

/** Lie-fi: every request from the context hangs — the handler never
 *  fulfils, the way a connection that never delivers presents itself.
 *  `unhang` removes the handler, so the paused requests continue and a
 *  late server answer arrives exactly as it would on a recovering hop. */
function hangNetwork(context: BrowserContext): { unhang: () => Promise<void> } {
  const hang = () => new Promise<void>(() => undefined);
  void context.route('**/*', hang);
  return {
    async unhang() {
      await context.unroute('**/*', hang);
    },
  };
}

/** The member's face in the nav: the avatar button's title, scoped to
 *  the nav (the same title sits on card assignee faces). */
const avatarOf = (page: Page) =>
  page.locator('[data-you-menu]').and(page.getByTitle(ROLES.member.name));
const signInFace = (page: Page) => page.getByRole('button', { name: /Sign in with a passkey/ });
const roadmapLink = (page: Page) => page.locator(`a[href$="/b/${BOARDS.roadmap}"]`).first();

/** No raw transport text and no framework crash face (offline-foundation
 *  J1's helper — the lie-fi answer must be as clean as the offline one). */
async function expectNoTransportLeakage(page: Page): Promise<void> {
  const body = await page.evaluate(() => document.body.innerText);
  expect(body, 'no raw transport text').not.toMatch(/TypeError|Failed to fetch|Load failed/i);
  expect(body, 'no framework crash face').not.toContain('Uncaught Client Exception');
}

// The journey's own ceiling: the navigation budget (3 s) plus the read
// budget (3 s) plus hydration land the saved data well inside this —
// while the pre-#148 behaviour (the network hanging until the
// browser's own 30 s navigation timeout, the reads never settling)
// cannot. The same ceiling the offline twin (J1) allows its paint.
const JOURNEY_CEILING_MS = 15_000;

test('lie-fi: a hanging navigation answers the shell and paints saved data', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const ctx = await memberContext(browser);
  const page = await ctx.newPage();

  // Warm online (J1's sequence): the saved reads (identity,
  // workspaces), the board's cache and the worker's precache all land.
  await openHome(page);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(column(page, 'To do')).toBeVisible();
  await openHome(page);
  await warmServiceWorker(page);
  await boardListSaved(page);

  // Lie-fi: the origin never answers. The hung document never fires
  // `load` (a hang never settles), so the journey awaits the COMMIT —
  // the moment the SW's budget answered the navigation, exactly the
  // behaviour under test. A missing budget shows up as a rejection
  // swallowed here and the paint assertions failing below.
  const hung = hangNetwork(ctx);
  const startedAt = Date.now();
  await page.goto(BOARDS_PATH, { waitUntil: 'commit' }).catch(() => {});

  // The shell answered and the reads' own budget painted the saved
  // copies — signed-in boards, inside the ceiling, not the browser's
  // 30 s hang.
  await expect(roadmapLink(page)).toBeVisible({ timeout: JOURNEY_CEILING_MS });
  const paintedMs = Date.now() - startedAt;
  expect(paintedMs, 'saved data paints inside the ceiling').toBeLessThan(JOURNEY_CEILING_MS);
  await expect(avatarOf(page)).toBeVisible();
  // Saved content, not the offline page — and never the signed-out face.
  await expect(page.getByText("You're offline", { exact: true })).toBeHidden();
  await expect(signInFace(page)).toBeHidden();
  await expectNoTransportLeakage(page);
  // The served document really is the fallback shell (emit-sw bakes
  // data-orb-shell into its <body>), not a cached SSR page.
  expect(await page.evaluate(() => document.body?.hasAttribute('data-orb-shell') ?? false)).toBe(
    true,
  );

  await hung.unhang();
  await ctx.close();
});

test('lie-fi: network-only routes keep waiting — the budget never answers sign-in', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await ctx.newPage();

  // A signed-out visit warms the worker (registration happens on every
  // app load, #254) and its precache — the shell EXISTS and could
  // wrongly answer if the budget ever leaked onto this route.
  await openHome(page);
  await expect(signInFace(page)).toBeVisible();
  await warmServiceWorker(page);
  const homeUrl = page.url();

  // Lie-fi: sign-in hangs. The goto stays parked — a hanging
  // navigation never settles, so there is no honest rejection to
  // await yet — and while it is parked the journey touches the page
  // with metadata only (`page.url()` needs no page JS). It gives the
  // would-be budget triple its time, then proves NOTHING committed:
  // had the budget leaked, the shell would have committed under
  // /auth by now and the URL would have moved.
  const hung = hangNetwork(ctx);
  const navigation = page.goto('/auth');
  await holdFor(page, 9_000);
  expect(page.url(), 'the navigation keeps waiting on the network').toBe(homeUrl);

  // The hop recovers: the paused fetch resumes (unroute continues the
  // requests it held) and the server's own sign-in page is what loads
  // — the exclusion preserved the ceremony's real answer. The parked
  // goto completes on that answer; the document is the server's
  // sign-in face (its heading and email form), not the shell.
  await hung.unhang();
  await navigation;
  await page.waitForFunction(
    () => (globalThis as { _$HY?: { done?: boolean } })._$HY?.done === true,
  );
  await expect(page.getByRole('heading', { name: 'Welcome to Orbit' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
  expect(await page.evaluate(() => document.body?.hasAttribute('data-orb-shell') ?? false)).toBe(
    false,
  );
  await ctx.close();
});
