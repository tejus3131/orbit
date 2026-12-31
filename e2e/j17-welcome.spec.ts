// J17: from no account to inside Orbit (ADR-0044). The form for new people, the
// welcome page that needs the terms and offers the rest, the way on to where they
// were going, and the countries Orbit is not open in.
import type { Page } from '@playwright/test';

import { expect, test } from './support/test';

import { signInWithMagicLink } from './support/auth';
import { gotoHydrated } from './support/board';
import { authFile, WORKSPACE_ALPHA } from './support/seed';
import { stackQuery, stackSql } from './support/stack';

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

test('someone from before agrees once, on whatever page they open', async ({ page }) => {
  const email = address('older');
  await signInWithMagicLink(page, email);
  stackSql(
    `update public.account_consents set terms_version = '2025-01-01'
      where account_id = (select id from public.accounts where email = '${email}');
     update public.accounts set created_at = now() - interval '90 days' where email = '${email}'`,
  );
  // Their data and the way out stay open without agreeing.
  await gotoHydrated(page, '/home/data');
  await expect(page.getByRole('heading', { name: 'Your data', level: 1 })).toBeVisible();
  // A slow connection: the page is still starting up when the answer is known.
  await page.route(/\/Frame-[^/]*\.js/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  await page.goto('/home/profile');
  await expect(page).toHaveURL('/welcome?next=%2Fhome%2Fprofile');
  await expectOnePage(page, 'Before you go on');
  await page.waitForFunction(
    () => (globalThis as { _$HY?: { done?: boolean } })._$HY?.done === true,
  );
  await page.getByRole('checkbox', { name: /I am 18 or older/ }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL('/home/profile');
});

test.describe('in a country Orbit is not open in', () => {
  test.use({ extraHTTPHeaders: { 'cf-ipcountry': 'DE' }, storageState: authFile('owner') });

  test('the app is closed by name, and your data is not', async ({ page }) => {
    for (const path of ['/', '/home', `/w/${WORKSPACE_ALPHA}`]) {
      await page.goto(path);
      await expect(page).toHaveURL('/unavailable');
    }
    await expect(
      page.getByRole('heading', { name: 'Orbit isn’t available in Germany yet' }),
    ).toBeVisible();
    await gotoHydrated(page, '/home/data');
    await expect(page.getByRole('heading', { name: 'Your data', level: 1 })).toBeVisible();
    // Moving inside the app asks the server too.
    await page.getByRole('link', { name: 'Home', exact: true }).first().click();
    await expect(page).toHaveURL('/unavailable');
  });
});

test('the policy is readable from anywhere', async ({ browser }) => {
  const context = await browser.newContext({
    extraHTTPHeaders: { 'cf-ipcountry': 'FR' },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  for (const [path, heading] of [
    ['/usage-data', 'What we record, and why'],
    ['/privacy', 'Privacy Policy'],
    ['/terms', 'Terms of Service'],
  ] as const) {
    await page.goto(path);
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
  }
  await page.goto('/auth?form=create');
  await expect(page.getByText(/isn’t open in France yet/)).toBeVisible();
  await context.close();
});
