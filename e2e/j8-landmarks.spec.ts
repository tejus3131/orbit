// J8: the document's structure, on a full load of every reachable route —
// the landmark rule (#229) and the board's viewport rule (#236). Before
// #229 the router outlet's loading fallback was itself a <main>: whenever
// it shared the document with the mounted route (a streamed SSR shell
// under real latency, a slow client navigation, or a hydration-detached
// copy) the page held two landmarks — a dead one first, the live board
// pushed below the fold (the "two bars, board appears after scrolling"
// recording, #236). The fallback is a non-landmark now
// (docs/standards/accessibility.md); these journeys hold it that way.
//
// Every route reachable without a one-time token is swept. The invite,
// connection, and mcp-authorize routes take tokens other journeys mint;
// /playground is env-gated to preview builds and 404s in this build —
// the 404 shell itself is covered via an unknown path.
import { expect, test, type Page } from './support/test';

import { column, gotoHydrated, openWorkspace } from './support/board';
import { BOARDS, TAGS, TEAMS, USERS, WORKSPACE_ALPHA, authFile } from './support/seed';

test.use({ storageState: authFile('owner') });

/** #236's acceptance sizes: a laptop and a phone. */
const SIZES = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
} as const;

test('a full load of every route mounts exactly one <main>', async ({ page }) => {
  const routes = [
    '/',
    `/b/${BOARDS.roadmap}`,
    '/home',
    '/home/profile',
    `/w/${WORKSPACE_ALPHA}`,
    `/w/${WORKSPACE_ALPHA}/settings`,
    '/search',
    `/u/${USERS.olivia}`,
    `/w/${WORKSPACE_ALPHA}/people`,
    `/w/${WORKSPACE_ALPHA}/tags`,
    `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`,
    `/t/${TEAMS.platform}`,
    '/auth',
    '/blog',
    '/blog/connect-claude-code-to-orbit',
    '/contact',
    '/terms',
    '/privacy',
    '/docs/mcp',
    '/no-such-route',
  ];
  for (const route of routes) {
    await test.step(route, async () => {
      await gotoHydrated(page, route);
      // One content landmark per page (#229, docs/standards/accessibility.md).
      await expect(page.locator('main')).toHaveCount(1);
    });
  }
});

/** #236's viewport contract, measured in-page: the board shell owns the
 *  viewport (100dvh minus the nav — no page scroll), and the board
 *  scroller is the page's one scroll container (columns scroll inside
 *  it: horizontally as a row, vertically per column). */
async function expectBoardFitsViewport(page: Page): Promise<void> {
  await expect(page.locator('main')).toHaveCount(1);
  const layout = await page.evaluate(() => {
    const scroll = document.scrollingElement ?? document.documentElement;
    const board = document.querySelector<HTMLElement>('[data-board-scroll]');
    const rect = board?.getBoundingClientRect();
    return {
      scrollHeight: scroll.scrollHeight,
      clientHeight: scroll.clientHeight,
      viewport: window.innerHeight,
      boardTop: rect?.top ?? null,
      boardBottom: rect?.bottom ?? null,
    };
  });
  // The page itself never scrolls — the document is the viewport tall.
  expect(layout.scrollHeight, 'the page does not scroll').toBeLessThanOrEqual(layout.clientHeight);
  // The one scroll container sits fully inside the viewport.
  expect(layout.boardTop, 'the board scroller starts on screen').toBeGreaterThanOrEqual(0);
  expect(layout.boardBottom, 'the board scroller ends inside the viewport').toBeLessThanOrEqual(
    layout.viewport,
  );
}

test('a full load of the board fits the viewport at 1440x900 and 390x844', async ({ browser }) => {
  for (const [label, viewport] of Object.entries(SIZES)) {
    await test.step(`full load, ${label} (${viewport.width}x${viewport.height})`, async () => {
      const context = await browser.newContext({
        viewport,
        storageState: authFile('owner'),
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
      // Cards, not just chrome: the lists actually rendered.
      await expect(page.locator('article[data-card]').first()).toBeVisible();
      await expectBoardFitsViewport(page);
      // The first column is on screen; columns may overflow horizontally.
      const todo = await column(page, 'To do').boundingBox();
      expect(todo, 'the first column is laid out').toBeTruthy();
      expect(todo!.y).toBeGreaterThanOrEqual(0);
      expect(todo!.y).toBeLessThan(viewport.height);
      await context.close();
    });
  }
});

test('a client navigation to the board fits the viewport at 1440x900 and 390x844', async ({
  browser,
}) => {
  for (const [label, viewport] of Object.entries(SIZES)) {
    await test.step(`client navigation, ${label} (${viewport.width}x${viewport.height})`, async () => {
      const context = await browser.newContext({
        viewport,
        storageState: authFile('owner'),
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      await openWorkspace(page);
      // A client-side navigation: the router intercepts the board link,
      // so the loading fallback and the board live in the SAME document —
      // the #229/#236 window at its tightest.
      await page.locator('[data-boards]').getByRole('link', { name: 'Roadmap' }).click();
      await expect(page).toHaveURL(/\/b\//);
      await expect(page.locator('article[data-card]').first()).toBeVisible();
      await expectBoardFitsViewport(page);
      await context.close();
    });
  }
});
