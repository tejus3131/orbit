// A workspace's colour (ADR-0035): the owner sets the default, a member may
// have their own, and a page opens in the right one.
import { expect, test, type Page } from './support/test';

import { gotoHydrated } from './support/board';
import { WORKSPACE_ALPHA, authFile } from './support/seed';

const SETTINGS = `/w/${WORKSPACE_ALPHA}/settings`;
const hue = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--orb-hue'));
const pick = (page: Page, group: string, name: string) =>
  page.getByRole('group', { name: group }).getByRole('radio', { name }).check({ force: true });

test('the owner sets the colour, and a member can have their own', async ({ browser }) => {
  const ownerContext = await browser.newContext({ storageState: authFile('owner') });
  const memberContext = await browser.newContext({ storageState: authFile('member') });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await gotoHydrated(member, SETTINGS);
    await expect(member.getByRole('group', { name: 'Your colour here' })).toBeVisible();
    await expect(member.getByRole('group', { name: 'Default colour' })).toHaveCount(0);

    await gotoHydrated(owner, SETTINGS);
    await pick(owner, 'Default colour', 'Sky');
    await expect.poll(() => hue(owner)).toBe('235');
    // The member's open page follows without a reload.
    await expect.poll(() => hue(member), { timeout: 15_000 }).toBe('235');

    await pick(member, 'Your colour here', 'Rose');
    await expect.poll(() => hue(member)).toBe('0');
    await expect(member.getByRole('button', { name: 'Use the default' })).toBeVisible();
    await expect.poll(() => hue(owner)).toBe('235');

    // Before any script of the app has run, the page is already in the colour.
    await member.route('**/*.js', (route) => route.abort());
    await member.goto(SETTINGS, { waitUntil: 'commit' });
    await expect.poll(() => hue(member)).toBe('0');
    await member.unroute('**/*.js');

    // Outside a workspace it is Orbit's own.
    await gotoHydrated(member, '/home');
    await expect.poll(() => hue(member)).toBe('95');

    await gotoHydrated(member, SETTINGS);
    await expect.poll(() => hue(member)).toBe('0');
    await member.getByRole('button', { name: 'Use the default' }).click();
    await expect.poll(() => hue(member)).toBe('235');
  } finally {
    await gotoHydrated(owner, SETTINGS);
    await pick(owner, 'Default colour', 'Butter');
    await expect.poll(() => hue(member), { timeout: 15_000 }).toBe('95');
    await ownerContext.close();
    await memberContext.close();
  }
});
