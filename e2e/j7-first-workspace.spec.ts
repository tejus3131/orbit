// J7: the first-run workspace creation (#235) — a brand-new user (no
// workspace) lands on the zero-workspace state, and that screen is their
// ENTIRE first-run path: if submitting it silently does nothing, the
// product is unusable for every new account. The journeys hold the
// screen to its contract:
//   * a create lands on the new workspace's empty dashboard — no reload,
//     no dead button (the #234 hydration family the card's report
//     matched, and the reason this journey exists)
//   * a FAILED create says why, keeps what was typed, and works again
//   * the submit shows its pending state and cannot be double-submitted
import { expect, test, type Page, type Route } from './support/test';

import { signInWithMagicLink } from './support/auth';

// Run-unique: every journey creates its own workspace rows (the shared
// seed rule — supabase/seed.sql stays untouched).
const RUN = Date.now().toString(36);

/** A fresh account with no workspace: the exact first-run shape. Magic
 *  link sign-in creates the user on the spot, and nothing else exists
 *  for them yet. */
async function firstRunUser(page: Page): Promise<void> {
  const email = `first-ws-${RUN}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  await page.goto('/auth');
  await signInWithMagicLink(page, email);
  // The magic-link landing is a full load of `/` — wait for hydration
  // before driving it (a click on a pre-hydration button is lost, the
  // very failure mode #234/#235 are about).
  await page.waitForFunction(
    () => (globalThis as { _$HY?: { done?: boolean } })._$HY?.done === true,
  );
  await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();
}

test('a brand-new user creates their first workspace and lands on its empty dashboard @smoke', async ({
  page,
}) => {
  await firstRunUser(page);

  await page.getByPlaceholder('e.g. Acme').fill(`First WS ${RUN}`);
  await page.getByRole('button', { name: 'Create workspace', exact: true }).click();

  // The new workspace's EMPTY dashboard, without any reload: the
  // search bar is the signed-in-and-current-workspace surface, the
  // empty text is the boards list of a workspace with no boards.
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
  await expect(page.getByText('No boards in this workspace yet')).toBeVisible();
});

test('a failed create shows the error, keeps the typed name, and succeeds on retry', async ({
  page,
}) => {
  const name = `Retry WS ${RUN}`;
  // Fail the create's RPC with a bare 500 — the client surfaces the
  // failed call (the server-function runtime's own error text, stable
  // across browsers; a route abort would surface a browser-specific
  // network message instead).
  const pattern = '**/_server/data/createWorkspace-*';
  await page.route(pattern, (route) =>
    route.fulfill({ status: 500, body: 'simulated create failure' }),
  );

  await firstRunUser(page);
  await page.getByPlaceholder('e.g. Acme').fill(name);
  await page.getByRole('button', { name: 'Create workspace', exact: true }).click();

  // Not silence: the card says the create failed (the #235 symptom was
  // "no error" — this assertion is the regression line for it).
  await expect(
    page.getByRole('alert').filter({ hasText: 'Could not create the workspace' }),
  ).toBeVisible();
  // The form keeps what was typed — the person may edit and retry, not
  // retype.
  await expect(page.getByPlaceholder('e.g. Acme')).toHaveValue(name);
  // The button left its pending state and is usable again.
  await expect(page.getByRole('button', { name: 'Create workspace', exact: true })).toBeEnabled();

  // Retry with the failure removed: the same submit now lands on the
  // dashboard — the screen recovered, not wedged.
  await page.unroute(pattern);
  await page.getByRole('button', { name: 'Create workspace', exact: true }).click();
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
});

test('the create button shows pending and a second submit sends no second request', async ({
  page,
}) => {
  const name = `Pending WS ${RUN}`;
  // Hold the create's POST until release() (the j4 hold pattern): the
  // request reaches the wire but gets no answer, freezing the submit in
  // its pending window for as long as the journey needs.
  const pattern = '**/_server/data/createWorkspace-*';
  const held: Route[] = [];
  await page.route(pattern, (route) => {
    if ((route.request().postData() ?? '').includes(name)) {
      held.push(route);
      return;
    }
    void route.continue();
  });

  await firstRunUser(page);
  await page.getByPlaceholder('e.g. Acme').fill(name);
  await page.getByRole('button', { name: 'Create workspace', exact: true }).click();

  // The pending state is visible and blocking: label flips and the
  // control disables for the whole in-flight window.
  const pending = page.getByRole('button', { name: 'Creating…' });
  await expect(pending).toBeVisible();
  await expect(pending).toBeDisabled();
  const mark = page.locator('[data-activity] .orb-mark');
  await expect(mark).toHaveAttribute('data-state', 'loading');

  // Hammer it: a click on the disabled button and Enter in the input
  // are both form submits the busy guard must swallow.
  await pending.click({ force: true }).catch(() => undefined);
  await page.getByPlaceholder('e.g. Acme').press('Enter');
  await expect(pending).toBeDisabled();
  expect(held.length, 'exactly one create request reached the server').toBe(1);

  // Let the held create land: it succeeds, and only its own dashboard
  // appears.
  for (const route of held) await route.continue();
  await expect(mark).toHaveAttribute('data-state', 'success');
  await page.unroute(pattern);
  await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
  await expect(page.getByText('No boards in this workspace yet')).toBeVisible();
});
