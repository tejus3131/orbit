// Orbit on a phone: one bar that names where you are, the left pane that follows
// the finger, and messages that stay in sight above the keyboard.
import { gotoHydrated } from './support/board';
import { BOARDS, ROLES, WORKSPACE_ALPHA, authFile } from './support/seed';
import { stackQuery } from './support/stack';
import { expect, test } from './support/test';

test.use({
  storageState: authFile('owner'),
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

const board = `/w/${WORKSPACE_ALPHA}/b/${BOARDS.roadmap}`;

test('a board and a conversation have one bar with their name in it', async ({ page }) => {
  await gotoHydrated(page, board);
  const trail = page.getByRole('navigation', { name: 'You are here' });
  await expect(trail.getByRole('button', { name: 'Roadmap', exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByText('Roadmap', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Back|Forward)$/ })).toHaveCount(0);

  // A page with a title of its own shows the way up instead.
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/tags`);
  await trail.getByRole('link', { name: /^Seed Alpha/ }).click();
  await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}`);
});

test('the trail always gets the name of the workspace', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const trail = page.getByRole('navigation', { name: 'You are here' });
  for (const path of ['/people', '/tags', `/b/${BOARDS.roadmap}`, '/people', '/channels']) {
    await page.goto(`/w/${WORKSPACE_ALPHA}${path}`);
    await expect(trail.getByRole('link', { name: 'Seed Alpha' })).toBeVisible();
  }
});

test('the left pane is pulled in and pushed out with a finger', async ({ page }) => {
  await gotoHydrated(page, board);
  const pane = page.getByRole('navigation', { name: 'Main' });
  const touch = await page.context().newCDPSession(page);
  const swipe = async (from: number, to: number, y = 600, down = 0) => {
    const at = (x: number, dy = 0) => [{ x, y: y + dy }];
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from) });
    for (let step = 1; step <= 8; step++)
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: at(from + ((to - from) * step) / 8, (down * step) / 8),
      });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await expect(page.locator('section[data-column]').first()).toBeVisible();
  await expect(pane).toBeHidden();
  await swipe(5, 260);
  await expect(pane).toBeVisible();
  await expect.poll(async () => (await pane.boundingBox())?.x).toBe(0);
  await swipe(240, 20);
  await expect(pane).toBeHidden();
  // Mostly downwards, it is a scroll.
  await swipe(5, 80, 300, 300);
  await expect(pane).toBeHidden();
});

test('a page in front says so, so no device gets a push', async ({ page }) => {
  const pages = () =>
    stackQuery(
      `select count(*)::int from public.pages_in_front p join public.accounts a on a.id = p.account_id where p.until > now() and a.display_name = '${ROLES.owner.name}'`,
    );
  await gotoHydrated(page, board);
  await expect.poll(pages).not.toEqual([0]);
});
