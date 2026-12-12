// J9: live-socket lifetime (#241). Every route opens live channels over
// `/_server/live/` wires; the sync engine's pull loop parks on a quiet
// channel forever, and an async generator suspended at that park can
// never process its `return()` — so before #241, leaving a route
// abandoned its pull loop and its sockets STAYED OPEN: each hop
// dashboard → board → dashboard accumulated one boardsStream plus one
// boardStream per visit, and six open wires saturate the browser's
// per-origin HTTP/1.1 connection cap — every later data call queued
// forever and the app wedged.
//
// This journey walks that exact path in ONE browser context — the only
// shape that reproduces it, because each fresh context leaks nothing
// visible and a full page load tears every socket down — and asserts
// the wire-level contract at every stop: exactly the CURRENT route's
// live requests are open, the left route's are closed, and no channel
// ever doubles. (Unit-level: src/lib/sync.test.tsx pins the engine's
// cancel discipline, src/lib/board-slices.test.tsx the shared-channel
// refcount, src/lib/cache.test.tsx the cascade that reaches the
// router's synchronous release.)
import { expect, test, type Page, type Request } from './support/test';

import { card, openWorkspace } from './support/board';
import { BOARDS, authFile } from './support/seed';

test.use({ storageState: authFile('member') });

/** `name[:ids]` for a live-wire URL — the channel identity. The wire
 *  name carries a build hash suffix (boardsStream-94748d80, stable for
 *  a run, identical across subscribers — the router dedupes by
 *  name+args); strip it so the identity is the channel's own name. */
function liveKey(url: string): string {
  const { pathname, searchParams } = new URL(url);
  const name = (pathname.split('/_server/live/')[1] ?? pathname).replace(/-[0-9a-f]{6,}$/, '');
  const args = searchParams.get('args');
  if (!args) return name;
  try {
    return `${name}:${JSON.parse(args).join(',')}`;
  } catch {
    return `${name}:${args}`;
  }
}

/** Track the context's open live wires: one entry per pending
 *  `/_server/live/` request, closed the moment it finishes, fails, or
 *  the app aborts it. */
function liveTracker(page: Page) {
  const open = new Map<Request, string>();
  page.on('request', (request) => {
    if (request.url().includes('/_server/live/')) open.set(request, request.url());
  });
  const close = (request: Request) => open.delete(request);
  page.on('requestfinished', close);
  page.on('requestfailed', close);
  return {
    /** Channel keys of the currently-open live wires, sorted. */
    keys: () => [...open.values()].map(liveKey).sort(),
  };
}

/** Since #296 the browser holds NO `/_server/live/` wire on any of these
 *  routes: the dashboard, the board (engine, drawer, chat, roster) and the
 *  shell's inbox all ride the rt v2 transport's ref-counted websocket
 *  topics (the v1 producers serve only the server render). The wire-level
 *  contract this journey pins — a route leave leaves nothing of its own
 *  open, nothing ever doubles — is therefore the empty set at every
 *  stop; a regression that re-opens a v1 producer client-side shows up
 *  here immediately. (The topic refcounts are unit-pinned:
 *  src/lib/rt/connection.test.tsx.) */
const DASHBOARD_LIVE: string[] = [];
const boardLive = (_boardId: string): string[] => [];

test('a route leave releases its live sockets — only the current route stays open (#241)', async ({
  page,
}) => {
  const live = liveTracker(page);
  const expectLive = (expected: string[]) =>
    expect.poll(() => live.keys(), { timeout: 10_000 }).toEqual(expected);

  // Dashboard: the app shell plus the boards engine.
  await openWorkspace(page);
  await expectLive(DASHBOARD_LIVE);

  // Dashboard → board (client nav): the dashboard's boardsStream must
  // close as its engine is disposed.
  await page.locator(`[data-boards] a[href$="/b/${BOARDS.roadmap}"]`).click();
  await expect(card(page, 'Seed card 1')).toBeVisible();
  await expectLive(boardLive(BOARDS.roadmap));

  // Board → dashboard (client nav): the board's channels must close.
  await page.locator('a[title="All boards"]').click();
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
  await expectLive(DASHBOARD_LIVE);

  // Dashboard → a second board: the same route, a different channel.
  await page.locator(`[data-boards] a[href$="/b/${BOARDS.announcements}"]`).click();
  await expect(card(page, 'Seed card 1')).toBeVisible();
  await expectLive(boardLive(BOARDS.announcements));

  // And home again: nothing from either board visit may linger.
  await page.locator('a[title="All boards"]').click();
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
  await expectLive(DASHBOARD_LIVE);
});
