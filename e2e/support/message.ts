// What a person does to a message: its actions are in the menu that a
// right-click opens on it.
import type { Locator } from '@playwright/test';

export async function messageMenu(
  row: Locator,
  action: 'Reply' | 'Copy link' | 'Copy text' | 'Edit' | 'Delete',
): Promise<void> {
  await row.locator('.orb-bubble').click({ button: 'right' });
  await row.page().locator('[data-pointer-menu]').getByText(action, { exact: true }).click();
}
