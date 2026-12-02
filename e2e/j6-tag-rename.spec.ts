// J6: the canonical test from docs/architecture/ui-data.md — a ONE-ROW
// change (a tag rename, done by another person in another browser
// context) updates every visible chip on THIS surface in one frame,
// with zero refetches: the card faces, the open drawer, and the tags
// hub all resolve the name from the entity store, so no surface
// refetches on its own. The only request the observer may make is the
// board engine's single realtime-driven re-snapshot — the designed
// propagation path — and nothing else.
import { expect, test } from '@playwright/test';

import { card, gotoHydrated } from './support/board';
import { authFile, BOARDS, TAGS, WORKSPACE_ALPHA } from './support/seed';

test.use({ storageState: authFile('member') });

test('a tag rename lands on every visible chip from one store write', async ({ page, browser }) => {
  // Two live browser contexts, realtime propagation waits, and a
  // fresh-context seed restore — this journey earns a wider budget than
  // the default.
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  // Not a perf- prefix: the assertions tell "old name gone" apart from
  // the new one by substring.
  const renamed = `e2e-${run}`;

  // Observer: Mia's board page. Seed card 20 carries the `perf` tag.
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  const faceChip = card(page, 'Seed card 20').getByText('#perf', { exact: true });
  await expect(faceChip).toBeVisible();

  await card(page, 'Seed card 20').click();
  const drawer = page.getByRole('complementary');
  // The drawer's tag chips live on its Settings tab (the chat tab is
  // comments) — and the editor's chip carries its remove button inside,
  // so the chip's text is "#perf×" (substring matching).
  await drawer.getByRole('button', { name: '⚙ Settings' }).click();
  const drawerChip = drawer.getByText('#perf');
  await expect(drawerChip).toBeVisible();

  // The actor renames in her own context (the per-tag page); Mia's page
  // stays put and must hear about it through realtime + the store.
  const olivia = await (
    await browser.newContext({
      storageState: authFile('owner'),
      serviceWorkers: 'block',
    })
  ).newPage();
  try {
    await gotoHydrated(olivia, `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`);
    await expect(olivia.getByTitle('Rename tag')).toBeVisible();

    // ── the zero-refetch window: everything the observer fetches from
    // here until every chip has moved is recorded (see the budget
    // assertion below).
    const fetched: string[] = [];
    const onRequest = (request: { url: () => string }) => {
      const url = request.url();
      if (url.includes('/_server/') || url.includes(':54321')) fetched.push(url);
    };
    page.on('request', onRequest);

    await olivia.getByTitle('Rename tag').click();
    await olivia.getByRole('textbox').first().fill(renamed);
    await olivia.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(olivia.getByText(`#${renamed}`)).toBeVisible();

    // No reload, no navigation: the chips move in place — the face chip
    // (no remove button, exact text) and the drawer chip (carries its
    // remove button, so "#…" + "×") both read the NEW name, and the old
    // name is gone from both.
    await expect(
      card(page, 'Seed card 20').getByText(`#${renamed}`, { exact: true }),
    ).toBeVisible();
    await expect(faceChip).toHaveCount(0);
    await expect(drawer.getByText(`#${renamed}`)).toBeVisible();
    await expect(drawerChip).toHaveCount(0);
    expect(page.url()).toContain(`/b/${BOARDS.roadmap}`);

    // The propagation budget: the observer fetched nothing beyond the
    // engines' own snapshot work (the realtime-driven re-snapshot, at
    // most a revision-cursor poll). No surface went refetching.
    expect(fetched.length, `observer fetched: ${fetched.join(' | ')}`).toBeLessThanOrEqual(2);
    page.off('request', onRequest);

    // The hub row agrees — reached by client-side navigation, so the
    // store carries across routes. The drawer is still open from the
    // chip check; its backdrop swallows header clicks, so close it
    // first. The close button is the FIRST "×" in the drawer — the tag
    // chips' remove buttons share the name.
    await drawer.getByRole('button', { name: '×' }).first().click();
    await expect(drawer).toHaveCount(0);
    await page.getByTitle('Switch workspace').click();
    // The switcher's entries are buttons inside its role="menu", so they
    // answer as menuitems, not links.
    await page.getByRole('menuitem', { name: 'Tags' }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${WORKSPACE_ALPHA}/tags$`));
    const hubRow = page.locator('a').filter({ hasText: `#${renamed}` });
    await expect(hubRow).toBeVisible();
  } finally {
    // Restore the seed's name (testing.md: a journey restores what it
    // changed) — in a FRESH owner context: a test timeout tears this
    // test's pages down mid-flight, and the restore must not depend on
    // whatever state they died in. Renaming to the same name is a
    // no-op, so this is safe even when the journey never renamed.
    await olivia
      .context()
      .close()
      .catch(() => {});
    const restoreCtx = await browser.newContext({
      storageState: authFile('owner'),
      serviceWorkers: 'block',
    });
    const restore = await restoreCtx.newPage();
    try {
      await gotoHydrated(restore, `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`);
      await restore.getByTitle('Rename tag').click();
      await restore.getByRole('textbox').first().fill(TAGS.perf.name);
      await restore.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(restore.getByText(`#${TAGS.perf.name}`)).toBeVisible({ timeout: 10_000 });
    } catch (restoreError) {
      // Never mask the original failure — but never lose the restore
      // failure either.
      console.error('[j6] tag rename restore failed:', restoreError);
    } finally {
      await restoreCtx.close();
    }
  }
});
