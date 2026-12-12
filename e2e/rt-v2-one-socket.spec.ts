// Card #296's wire contract: one WebSocket per viewer. Every realtime
// surface — the data topics, presence, the workspace relay, the theme and
// membership watches — multiplexes on the one browserClient() socket, and
// no v1 `/_server/live/` producer is ever requested. Walked on the
// dashboard, a board and the members page, both as full loads and as
// client navigations (a leave must not leave a second socket behind).
import { expect, test, type Page } from './support/test';
import { holdFor } from './support/quiet';

import { card, openWorkspace } from './support/board';
import { BOARDS, WORKSPACE_ALPHA, authFile } from './support/seed';

test.use({ storageState: authFile('admin') });

/** Track the page's open realtime sockets and any v1 live-wire request. */
function wireTracker(page: Page) {
  const open = new Set<object>();
  const liveRequests: string[] = [];
  let peak = 0;
  page.on('websocket', (socket) => {
    if (!socket.url().includes('/realtime/v1/websocket')) return;
    open.add(socket);
    peak = Math.max(peak, open.size);
    socket.on('close', () => open.delete(socket));
  });
  page.on('request', (request) => {
    if (request.url().includes('/_server/live/')) liveRequests.push(request.url());
  });
  return {
    open: () => open.size,
    peak: () => peak,
    liveRequests,
    reset: () => {
      open.clear();
      peak = 0;
    },
  };
}

/** One socket is up, and stays the only one while the surface settles. */
async function expectOneSocket(page: Page, wire: ReturnType<typeof wireTracker>): Promise<void> {
  await expect.poll(wire.open, { timeout: 15_000 }).toBe(1);
  // Past the lazy hub chunks' joins (theme, inbox, surface topics).
  await holdFor(page, 3_000);
  expect(wire.open()).toBe(1);
  expect(wire.peak()).toBe(1);
}

test('dashboard, board and members each hold exactly one WebSocket, across client navigation', async ({
  page,
}) => {
  const wire = wireTracker(page);

  await openWorkspace(page);
  await expectOneSocket(page, wire);

  await page.locator(`[data-boards] a[href$="/b/${BOARDS.roadmap}"]`).click();
  await expect(card(page, 'Seed card 1')).toBeVisible();
  await expectOneSocket(page, wire);

  await page.locator('a[title="All boards"]').click();
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
  await expectOneSocket(page, wire);

  expect(wire.liveRequests).toEqual([]);
});

for (const [name, path] of [
  ['board', `/b/${BOARDS.roadmap}`],
  ['members', `/w/${WORKSPACE_ALPHA}/people`],
  ['dashboard', '/'],
] as const) {
  test(`a full load of the ${name} page holds exactly one WebSocket`, async ({ page }) => {
    const wire = wireTracker(page);
    await page.goto(path);
    await expectOneSocket(page, wire);
    expect(wire.liveRequests).toEqual([]);
  });
}

// The own-profile watch end to end (0139): a theme saved on one device
// applies on another without a reload.
test('a theme change on one device reaches an open page on another', async ({ page, browser }) => {
  await page.goto('/home/appearance');
  const other = await browser.newContext({ storageState: authFile('admin') });
  const device = await other.newPage();
  await device.goto('/home/appearance');
  const dark = () => device.evaluate(() => document.documentElement.classList.contains('dark'));
  try {
    await page.getByRole('radio', { name: /Light/ }).click();
    await expect.poll(dark, { timeout: 15_000 }).toBe(false);
    await page.getByRole('radio', { name: /Dark/ }).click();
    await expect.poll(dark, { timeout: 15_000 }).toBe(true);
  } finally {
    await page.getByRole('radio', { name: /System/ }).click();
    await other.close();
  }
});
