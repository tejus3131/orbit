// J3: the board lifecycle an editor walks every day — create a board,
// add a list and a card, edit the card, drag it to another list, resolve
// it. Every name carries a run id so reruns never collide.
import { expect, test } from './support/test';

import { card, column, gotoHydrated, openWorkspace } from './support/board';
import { waitForQuiet } from './support/quiet';
import { authFile } from './support/seed';

test.use({ storageState: authFile('owner') });

test(
  'create board → list → card → edit → move → resolve',
  { tag: '@smoke' },
  async ({ page, browser }) => {
    const run = Date.now().toString(36);
    const boardName = `E2E board ${run}`;
    const listName = `Review ${run}`;
    const title = `E2E card ${run}`;
    const renamed = `${title} (renamed)`;

    await test.step('create the board from home', async () => {
      await openWorkspace(page, 'Seed Alpha');
      await page.getByRole('button', { name: '+ New board' }).click();
      await page.getByPlaceholder('Q4 launch, Bug triage…').fill(boardName);
      await page.getByRole('button', { name: 'Create board' }).click();
      await page.getByRole('link', { name: boardName }).click();
      await expect(page).toHaveURL(/\/b\/[0-9a-f-]{36}$/);
      // New boards start with the default lists.
      await expect(column(page, 'To do')).toBeVisible();
    });

    await test.step('add a list', async () => {
      await page.getByRole('button', { name: '+ Add list' }).click();
      await page.getByPlaceholder('List name…').fill(listName);
      await page.getByRole('button', { name: 'Add list', exact: true }).click();
      await expect(column(page, listName)).toBeVisible();
    });

    await test.step('add a card to To do', async () => {
      const todo = column(page, 'To do');
      await todo.getByRole('button', { name: '+ Add card' }).click();
      await todo.getByPlaceholder('Card title…').fill(title);
      await todo.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(card(todo, title)).toBeVisible();
      // Wait for the durable echo (the pending badge clears on the ack).
      // Editing a card whose create is still in flight leaves a ghost
      // duplicate on the board — a product race reported on #154, not
      // what this journey covers.
      await expect(card(todo, title).getByText('Syncing')).toHaveCount(0);
    });

    const drawer = page.getByRole('complementary');

    await test.step('edit title and description in the drawer', async () => {
      await card(page, title).click();
      await drawer.getByRole('button', { name: '⚙ Settings' }).click();
      const titleInput = drawer
        .getByText('Title', { exact: true })
        .locator('..')
        .getByRole('textbox');
      await titleInput.fill(renamed);
      await titleInput.press('Enter');
      await expect(card(page, renamed)).toBeVisible();

      await drawer.getByRole('button', { name: 'Add description' }).click();
      await drawer.getByRole('textbox').last().fill(`Steps for ${run}`);
      await drawer.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(drawer.getByText(`Steps for ${run}`)).toBeVisible();
      await drawer.getByRole('button', { name: '×' }).click();
      await expect(drawer).toBeHidden();
    });

    await test.step('drag the card to In progress, and it stays there', async () => {
      // Quiet first: a refresh that re-renders the card mid-drag drops the drag.
      await waitForQuiet(page);
      const saved = page.waitForResponse((res) => /\/_server\/data\/moveCard/.test(res.url()));
      await card(page, renamed).dragTo(column(page, 'In progress'));
      await expect(card(column(page, 'In progress'), renamed)).toBeVisible();
      await expect(card(column(page, 'To do'), renamed)).toHaveCount(0);
      expect((await saved).ok()).toBe(true);

      // Durable, not just optimistic: a fresh context (no device cache,
      // no optimistic state) renders the board from the server.
      const fresh = await browser.newContext({
        storageState: authFile('owner'),
        serviceWorkers: 'block',
      });
      const other = await fresh.newPage();
      await other.goto(page.url());
      await expect(card(column(other, 'In progress'), renamed)).toBeVisible();
      await fresh.close();
    });

    await test.step('resolve the card', async () => {
      await card(page, renamed).click();
      await drawer.getByRole('button', { name: '✓ Resolve' }).click();
      await expect(drawer.getByRole('button', { name: '↩ Unresolve' })).toBeVisible();
      await expect(card(page, renamed)).toHaveCount(0);
    });
  },
);

// Regression (#234): a full load of `/` must hydrate — the workspace
// picker's buttons take clicks with no client-side detour. Before the
// sync engine's outbox effect ran on both faces, every hydration key
// after it shifted by one and the dashboard hydrated detached: dead
// buttons, frozen list. j0's journeys hold the whole family.
test('home is interactive on a full page load', async ({ page }) => {
  await gotoHydrated(page, '/');
  await page.getByRole('button', { name: /^Seed Alpha .*Open/ }).click();
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible({ timeout: 5_000 });
});
