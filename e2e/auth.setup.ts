// Signs each seeded role in once (magic link via Mailpit) and saves its
// storageState; journeys start signed in with `test.use({ storageState })`.
// Journeys that test the sign-in flow itself (J1, J2) start signed out.
import { expect, test as setup } from '@playwright/test';

import { signInWithMagicLink } from './support/auth';
import { ROLES, authFile, type Role } from './support/seed';

for (const role of Object.keys(ROLES) as Role[]) {
  setup(`sign in as ${role}`, async ({ page }) => {
    await signInWithMagicLink(page, ROLES[role].email);
    await expect(page.getByRole('button', { name: ROLES[role].name })).toBeVisible();
    await page.context().storageState({ path: authFile(role) });
  });
}
