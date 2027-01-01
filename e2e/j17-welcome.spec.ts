// J17: from no account to inside Orbit (ADR-0044). The form for new people, the
// welcome page that needs the terms and offers the rest, the way on to where they
// were going, and the countries Orbit is not open in.
import type { Page } from '@playwright/test';

import { expect, test } from './support/test';

import { signInWithMagicLink } from './support/auth';
import { gotoHydrated } from './support/board';
import { authFile, WORKSPACE_ALPHA } from './support/seed';
import { stackQuery, stackSql } from './support/stack';
import { sayYes } from './support/confirm';

const RUN = Date.now().toString(36);
const address = (what: string) =>
  `welcome-${what}-${RUN}-${Math.random().toString(36).slice(2, 6)}@example.test`;

const consentOf = (email: string) =>
  stackQuery(
    `select (c.terms_version is not null, c.tracking, c.tracking_refusals)::text
       from public.accounts a left join public.account_consents c on c.account_id = a.id
      where a.email = '${email}'`,
  )[0];

/** The page somebody came from must be gone, not left above this one. */
async function expectOnePage(page: Page, heading: string): Promise<void> {
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeInViewport();
  await expect(page.locator('main')).toHaveCount(1);
}

test(
  'a new person signs up, says who they are, agrees and goes on',
  { tag: '@smoke' },
  async ({ page }) => {
    const email = address('new');
    await gotoHydrated(page, '/auth');
    await page.getByRole('link', { name: 'Create account' }).click();
    await expect(page.getByRole('button', { name: /passkey/ })).toHaveCount(0);
    await signInWithMagicLink(page, email, { form: 'create', stopAtWelcome: true });

    await expect(page).toHaveURL('/welcome?next=%2Fopen');
    await expect(page.getByRole('heading', { name: 'Set up your profile' })).toBeVisible();
    const terms = page.getByRole('checkbox', { name: /I am 18 or older/ });
    const better = page.getByRole('checkbox', { name: /Help make Orbit better/ });
    await expect(terms).not.toBeChecked();
    await expect(better).not.toBeChecked();

    // The app cannot be reached around it.
    await page.goto('/home');
    await expect(page).toHaveURL('/welcome?next=%2Fhome');
    await expectOnePage(page, 'Set up your profile');
    await page.waitForFunction(
      () => (globalThis as { _$HY?: { done?: boolean } })._$HY?.done === true,
    );

    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('alert')).toHaveText('Tick the first box to go on.');
    await page.getByLabel('Your name').fill('Wanda Welcome');
    await terms.check();
    await better.check();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Wanda Welcome' })).toBeVisible();
    expect(consentOf(email)).toBe('(t,t,0)');
    // Once is enough.
    await page.goto('/welcome');
    await expect(page).not.toHaveURL(/welcome/);
    await expect(page.locator('main')).toHaveCount(1);
  },
);

test('without the optional box everything works, and the switch changes the answer', async ({
  page,
}) => {
  const email = address('no');
  await signInWithMagicLink(page, email);
  await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();
  expect(consentOf(email)).toBe('(t,f,1)');
});

test('an invitation goes on after the welcome page', async ({ page, browser }) => {
  const email = address('invited');
  const ownerCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  let link = '';
  try {
    const owner = await ownerCtx.newPage();
    await gotoHydrated(owner, `/w/${WORKSPACE_ALPHA}/people`);
    await owner.getByRole('button', { name: 'Invite people' }).click();
    await owner.getByPlaceholder('teammate@company.com').fill(email);
    await owner.getByRole('button', { name: 'Invite', exact: true }).click();
    link = await owner.getByLabel('Invite link').inputValue();

    await page.goto(link);
    await expect(page).toHaveURL(/\/auth\?next=/);
    await page.getByRole('link', { name: 'Create account' }).click();
    await signInWithMagicLink(page, email, { form: 'create', stopAtWelcome: true });
    await expect(page.getByText('Your invitation comes next.')).toBeVisible();
    await page.waitForFunction(
      () => (globalThis as { _$HY?: { done?: boolean } })._$HY?.done === true,
    );
    await page.getByRole('checkbox', { name: /I am 18 or older/ }).check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Seed Alpha' })).toBeVisible();
    await page.getByRole('button', { name: 'Join workspace' }).click();
    await expect(page).toHaveURL(`/w/${WORKSPACE_ALPHA}`);
  } finally {
    await ownerCtx.close();
    // The seed roster belongs to every other journey.
    stackSql(`delete from auth.users where email = '${email}'`);
  }
});

test('changed terms are asked about in a popup, over the page they opened', async ({
  page,
  context,
}) => {
  const email = address('older');
  await signInWithMagicLink(page, email);
  stackSql(
    `update public.account_consents set terms_version = '2025-01-01', tracking = true
      where account_id = (select id from public.accounts where email = '${email}');
     update public.accounts set created_at = now() - interval '90 days' where email = '${email}'`,
  );
  const popup = page.getByRole('dialog', { name: 'Our terms have changed' });
  // Their data and the way out stay open without agreeing.
  await gotoHydrated(page, '/home/data');
  await expect(page.getByRole('heading', { name: 'Your data', level: 2 })).toBeVisible();
  await expect(popup).toHaveCount(0);
  // The welcome page is for new people.
  await page.goto('/welcome?next=%2Fhome%2Fprofile');
  await expect(page).toHaveURL('/home/profile');
  await expect(popup).toBeVisible();
  // Esc, as often as you like, is not an answer.
  for (let times = 0; times < 3; times += 1) await page.keyboard.press('Escape');
  await expect(popup).toBeVisible();
  // Without a connection what was saved stays readable.
  await context.setOffline(true);
  await expect(popup).toHaveCount(0);
  await context.setOffline(false);
  await expect(popup).toBeVisible();
  // An older yes does not cover what is recorded now.
  await expect(popup.getByRole('checkbox')).not.toBeChecked();
  await popup.getByRole('link', { name: 'Export or delete your data' }).click();
  await expect(page).toHaveURL('/home/data');
  await expect(popup).toHaveCount(0);
  await page.goBack();
  await popup.getByRole('button', { name: 'Agree and continue' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page).toHaveURL('/home/profile');
  expect(consentOf(email)).toBe('(t,f,4)');
  await gotoHydrated(page, '/home/profile');
  await expect(popup).toHaveCount(0);
});

test.describe('in a country Orbit is not open in', () => {
  test.use({ extraHTTPHeaders: { 'cf-ipcountry': 'DE' }, serviceWorkers: 'block' });
  const closed = (page: Page) =>
    page.getByRole('heading', { name: 'Orbit isn’t available in Germany yet' });

  test.describe('signed in', () => {
    test.use({ storageState: authFile('owner') });

    test('every address is the closed screen, and none of its page is loaded', async ({ page }) => {
      const asked: string[] = [];
      page.on('request', (request) => {
        const name = /\/_server\/(?:data\/)?([A-Za-z]+)/.exec(request.url())?.[1];
        if (name) asked.push(name);
      });
      for (const path of [
        '/',
        '/home',
        `/w/${WORKSPACE_ALPHA}`,
        '/blog',
        '/privacy',
        '/auth',
        '/nope',
      ]) {
        const response = await page.goto(path);
        expect(response?.status(), path).toBe(403);
        await expect(page).toHaveURL(path);
        await expect(closed(page)).toBeVisible();
        expect(await response!.text(), path).not.toContain('Seed Alpha');
      }
      expect(asked.filter((name) => !['readMe', 'readFlagSnapshot'].includes(name))).toEqual([]);
      // Nothing to go to: the only link takes the data away.
      const links = await page
        .getByRole('link')
        .evaluateAll((all) => all.map((link) => link.getAttribute('href')));
      expect(links.filter((href) => !href?.startsWith('mailto:'))).toEqual(['/api/account/export']);
      await expect(page.getByRole('button', { name: 'Delete account…' })).toBeVisible();
    });

    test('the data can be taken away', async ({ page }) => {
      await gotoHydrated(page, '/home');
      const file = page.waitForEvent('download');
      await page.getByRole('link', { name: 'Export my data' }).click();
      expect((await file).suggestedFilename()).toMatch(/\.json$/);
    });

    test('a call of the app is refused, whoever makes it', async ({ page, request }) => {
      await page.goto('/home');
      const refused = await request.get('/_server/data/getWorkspaces-1a2b', {
        headers: { 'cf-ipcountry': 'DE' },
      });
      expect(refused.status()).toBe(403);
    });
  });

  test('a visitor sees what Orbit is and can say they want it, and nobody signs in', async ({
    page,
  }) => {
    for (const path of ['/w/anything', '/auth', '/auth?form=create']) {
      expect((await page.goto(path))?.status()).toBe(403);
      await expect(page).toHaveURL(path);
      await expect(closed(page)).toBeVisible();
      await expect(page.getByRole('textbox')).toHaveCount(0);
      // Nothing of Orbit is linked: it would not open.
      const links = await page
        .getByRole('link')
        .evaluateAll((all) => all.map((link) => link.getAttribute('href') ?? ''));
      expect(links.length).toBeGreaterThan(0);
      for (const href of links) expect(href).toMatch(/^(mailto:|https:\/\/github\.com\/)/);
    }
    await page.getByRole('button', { name: 'I’d like Orbit in Germany' }).first().click();
    await expect(page).toHaveURL('/?wish=counted');
    await expect(page.getByText('Thank you, you are counted.').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'I’d like Orbit in Germany' })).toHaveCount(0);
    await page.goto('/auth/confirm?code=anything');
    await expect(page).toHaveURL('/');
    await expect(closed(page)).toBeVisible();
  });

  test('deleting and signing out end on the same screen', async ({ page, browser }) => {
    // Signed in at home, then abroad with the same browser.
    const email = address('abroad');
    const home = await browser.newContext({ extraHTTPHeaders: {}, serviceWorkers: 'block' });
    await signInWithMagicLink(await home.newPage(), email);
    const session = await home.storageState();
    await home.close();
    await page.context().addCookies(session.cookies);

    await gotoHydrated(page, '/home');
    await page.getByRole('button', { name: 'Delete account…' }).click();
    await page.getByLabel('Type “delete” to confirm').fill('delete');
    await sayYes(page, 'Delete account');
    await expect(page.getByText('Your account will be deleted in 30 days.')).toBeVisible();
    await expect(closed(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  });

  test('signing out works there', async ({ page, browser }) => {
    const home = await browser.newContext({ extraHTTPHeaders: {}, serviceWorkers: 'block' });
    await signInWithMagicLink(await home.newPage(), address('leaving'));
    const session = await home.storageState();
    await home.close();
    await page.context().addCookies(session.cookies);
    await gotoHydrated(page, '/home');
    await page.getByRole('button', { name: 'Sign out…' }).click();
    await sayYes(page, 'Sign out');
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    await expect(closed(page)).toBeVisible();
  });
});
