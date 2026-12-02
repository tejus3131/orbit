// J1: magic-link sign-in, and the signed-out deep-link return path (#105).
// GoTrue refuses a second link for one address within a second
// (max_frequency), so every sign-in running concurrently in the chromium
// project uses its own address: Bea and Adam here, whom the setup
// project never signs in.
import { expect, test } from '@playwright/test';

import { signInWithMagicLink } from './support/auth';
import { BOARDS } from './support/seed';

const BETA = { email: 'beta@example.test', name: 'Bea Beta' };
const ADMIN = { email: 'admin@example.test', name: 'Adam Admin' };

test('magic link signs in and lands on home', { tag: '@smoke' }, async ({ page }) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, BETA.email);

  await expect(page).toHaveURL('/');
  await expect(page.getByRole('button', { name: BETA.name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your workspaces' })).toBeVisible();
});

test(
  'a signed-out board deep link returns to the board after sign-in',
  { tag: '@smoke' },
  async ({ page }) => {
    const boardPath = `/b/${BOARDS.roadmap}`;
    await page.goto(boardPath);

    await expect(page).toHaveURL(`/sign-in?next=${encodeURIComponent(boardPath)}`);
    await signInWithMagicLink(page, ADMIN.email);

    await expect(page).toHaveURL(boardPath);
    // Editors see the board name as its rename control.
    await expect(page.getByRole('button', { name: 'Roadmap', exact: true })).toBeVisible();
  },
);
