import { expect, type Locator, type Page } from '@playwright/test';

/** Says yes in the one confirmation dialog (ADR-0047); `action` is the whole
 *  text of its red button. */
export const sayYes = (page: Page, action: string) =>
  page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click();

/** Takes board access away in the open settings. The list can first show the
 *  copy saved on the device, so this waits until the row shows the access. */
export const takeAccess = async (page: Page, row: Locator) => {
  const none = row.getByRole('button', { name: 'None', exact: true });
  await expect(none).toHaveAttribute('aria-pressed', 'false');
  await none.click();
  await sayYes(page, 'Remove access');
};
