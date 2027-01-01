// J13: asking to delete the account (ADR-0033). The 30-day grace is only
// cancelled by a new sign-in, so the request has to end the session, and
// signing in again has to withdraw it. The account is fresh, like J7's,
// so no seeded person is touched.
import { expect, test } from './support/test';
import { holdFor } from './support/quiet';

import { signInWithMagicLink } from './support/auth';
import { gotoHydrated } from './support/board';
import { stackQuery, stackSql } from './support/stack';
import { sayYes } from './support/confirm';

test('asking to delete signs you out; signing in again keeps the account', async ({ page }) => {
  const email = `delete-me-${Date.now().toString(36)}@example.test`;
  const pending = () =>
    stackQuery(
      `select count(*) from public.account_deletions d
         join auth.users u on u.id = d.account_id where u.email = '${email}'`,
    )[0];

  try {
    await signInWithMagicLink(page, email);
    const signedInAt = Date.now();

    await gotoHydrated(page, '/home/data');
    await page.getByRole('button', { name: 'Delete account…' }).click();
    await page.getByRole('textbox', { name: 'Type “delete” to confirm' }).fill('delete');
    await sayYes(page, 'Delete account');

    await expect(page).toHaveURL('/auth?deletion=scheduled');
    await expect(page.getByText('Your account will be deleted in 30 days.')).toBeVisible();
    expect(pending()).toBe('1');

    // GoTrue refuses a second link for one address within a second.
    const waitMs = 1100 - (Date.now() - signedInAt);
    if (waitMs > 0) await holdFor(page, waitMs);
    await signInWithMagicLink(page, email);
    await expect.poll(pending, { message: 'the request is withdrawn' }).toBe('0');
  } finally {
    stackSql(`delete from auth.users where email = '${email}'`);
  }
});
