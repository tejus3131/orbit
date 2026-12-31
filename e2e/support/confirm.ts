import type { Page } from '@playwright/test';

/** Says yes in the one confirmation dialog (ADR-0047); `action` is the whole
 *  text of its red button. */
export const sayYes = (page: Page, action: string) =>
  page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click();
