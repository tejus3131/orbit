// J8: the document's structure, on a full load of every reachable route —
// the landmark rule (#229). Before #229 the router outlet's loading
// fallback was itself a <main>: whenever it shared the document with the
// mounted route (a streamed SSR shell under real latency, a slow client
// navigation, or a hydration-detached copy) the page held two landmarks —
// a dead one first, the live board pushed below the fold (the "two bars,
// board appears after scrolling" recording, #236). The fallback is a
// non-landmark now (docs/standards/accessibility.md); this journey holds
// it that way.
//
// Every route reachable without a one-time token is swept. The invite,
// connection, and mcp-authorize routes take tokens other journeys mint;
// /playground is env-gated to preview builds and 404s in this build —
// the 404 shell itself is covered via an unknown path.
import { expect, test } from '@playwright/test';

import { gotoHydrated } from './support/board';
import { BOARDS, TAGS, TEAMS, USERS, WORKSPACE_ALPHA, authFile } from './support/seed';

test.use({ storageState: authFile('owner') });

test('a full load of every route mounts exactly one <main>', async ({ page }) => {
  const routes = [
    '/',
    `/b/${BOARDS.roadmap}`,
    '/profile',
    '/search',
    `/u/${USERS.olivia}`,
    `/w/${WORKSPACE_ALPHA}/members`,
    `/w/${WORKSPACE_ALPHA}/tags`,
    `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`,
    `/w/${WORKSPACE_ALPHA}/t/${TEAMS.platform}`,
    '/sign-in',
    '/contact',
    '/legal/terms',
    '/legal/privacy',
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
