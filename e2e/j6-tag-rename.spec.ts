// J6: the canonical test from docs/architecture/ui-data.md — a ONE-ROW
// change (a tag rename, done by another person in another browser
// context) updates every visible chip in one frame, with ZERO
// refetches: every surface resolves the name from the entity store.
//
// docs/architecture/overview.md → "The canonical test today: fails":
// NO observer page is zero-refetch today, and both journeys assert the
// full criterion anyway, as KNOWN EXPECTED FAILURES (test.fail) with
// the same root cause:
// - the BOARD surfaces (card face + open drawer) move through
//   boardStream's in-memory fold — the observer's browser fetches
//   exactly nothing (asserted: zero). But the board route ALSO opens
//   workspaceStream (the ws-detail liveQuery that powers the settings
//   drawer, keyed on the board's workspace — src/routes/b/[boardId].tsx),
//   and the rename wakes it: the server re-runs its full
//   loadWorkspaceDetail read (src/lib/workspaces.ts:364) and pushes the
//   value over the ALREADY-OPEN stream. collectRefetches cannot see
//   that re-fetch — the pushed value is its only browser-side shadow —
//   so the journey counts pushes too and asserts zero. Today it
//   receives 1 (probe, 2026-12-02): the page is not zero-refetch even
//   though the chips themselves fetch nothing.
// - the TAGS HUB row moves only through that same workspaceStream
//   re-fetch, plus the counts liveQuery re-firing (getTagCardCounts)
//   off the re-ingested detail — both browser-visible.
// Both journeys stay red-as-expected until the store/consolidation
// phase removes the workspace refetch; the day one turns green, delete
// its test.fail line.
//
// Both journeys measure fetches on a shared realtime fabric, so they
// run in the `chromium-canonical` Playwright project, strictly after
// every other journey (playwright.config.ts): a concurrent journey's
// writes legitimately resync open observers — any team_members write
// anywhere resyncs every open board (src/lib/boards.ts:447) — and
// those fetches would read as propagation refetches that are not.
import { expect, test, type Page } from '@playwright/test';

import { card, gotoHydrated } from './support/board';
import { authFile, BOARDS, TAGS, WORKSPACE_ALPHA } from './support/seed';

test.use({ storageState: authFile('member') });

/** The observer's refetch-class requests, collected while active:
 *  server functions and direct Supabase REST/auth/storage reads.
 *  Realtime websockets are transport, not refetches, and are excluded. */
function collectRefetches(page: Page): () => string[] {
  const seen: string[] = [];
  const onRequest = (request: { url: () => string; resourceType: () => string }) => {
    if (request.resourceType() === 'websocket') return;
    const url = request.url();
    if (url.includes('/_server/') || url.includes(':54321')) {
      seen.push(url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]);
    }
  };
  page.on('request', onRequest);
  return () => {
    page.off('request', onRequest);
    return seen;
  };
}

/** Init-script counter for workspaceStream's pushed values (SSE `data:`
 *  messages). Any surface that moves only through the workspace
 *  re-fetch today — the hub row, the board page's ws-detail engine —
 *  does so via such a push: a push during propagation is the re-fetch's
 *  shadow on the wire, the only one it casts (the read itself happens
 *  server-side, inside the already-open stream). */
const WS_PUSH_INIT = `
  window.__wsChunks = [];
  (() => {
    const orig = window.fetch;
    window.fetch = async (...args) => {
      const res = await orig(...args);
      try {
        if (String(args[0]).includes('workspaceStream')) {
          const [a, b] = res.body.tee();
          const reader = b.getReader();
          const dec = new TextDecoder();
          (async () => {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              window.__wsChunks.push(dec.decode(value));
            }
          })();
          return new Response(a, { headers: res.headers, status: res.status });
        }
      } catch {}
      return res;
    };
  })();
`;
const wsPushes = (page: Page) =>
  page.evaluate(() => {
    const chunks = (window as unknown as { __wsChunks?: string[] }).__wsChunks ?? [];
    return (chunks.join('').match(/^data:/gm) ?? []).length;
  });

// KNOWN EXPECTED FAILURE — see the file header: the board route opens
// workspaceStream alongside boardStream, and the rename wakes it — the
// server re-runs its full loadWorkspaceDetail read and pushes the value
// over the open stream (1 push measured). The journey asserts the full
// zero criterion anyway; test.fail() keeps CI green until the
// store/consolidation phase removes the workspace refetch. The day the
// journey starts PASSING, delete the test.fail() line and this note.
test('a tag rename reaches the board chips with zero refetches', async ({ page, browser }) => {
  test.fail();
  // Two live browser contexts, realtime propagation waits, and a
  // fresh-context seed restore — this journey earns a wider budget
  // than the default.
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  // Not a perf- prefix: the assertions tell "old name gone" apart from
  // the new one by substring.
  const renamed = `e2e-${run}`;

  // Observer: Mia's board page with the drawer open on its Settings
  // tab — the two board surfaces that show the tag. Seed card 20
  // carries the `perf` tag. The push counter is installed before the
  // app loads: the board page's own workspaceStream (ws-detail) is one
  // of the things this journey measures.
  await page.addInitScript(WS_PUSH_INIT);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  const faceChip = card(page, 'Seed card 20').getByText('#perf', { exact: true });
  await expect(faceChip).toBeVisible();
  await card(page, 'Seed card 20').click();
  const drawer = page.getByRole('complementary');
  // The drawer's tag chips live on its Settings tab (the chat tab is
  // comments) — and the editor's chip carries its remove button
  // inside, so the chip's text is "#perf×" (substring matching).
  await drawer.getByRole('button', { name: '⚙ Settings' }).click();
  const drawerChip = drawer.getByText('#perf');
  await expect(drawerChip).toBeVisible();
  // Let the opened streams settle — the ws-detail stream re-keys from
  // '' to the board's workspace when the snapshot lands, and its
  // initial value pushes arrive here — so the baselines below start on
  // a quiet page and nothing is excused by load-time activity.
  await page.waitForTimeout(3_500);

  // The actor renames in her own context (the per-tag page); Mia's
  // page stays put and must hear about it through realtime + the store.
  const actorCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const olivia = await actorCtx.newPage();
  let failed = false;
  try {
    await gotoHydrated(olivia, `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`);
    await expect(olivia.getByTitle('Rename tag')).toBeVisible();

    // ── the zero-refetch window: everything Mia's page fetches or has
    // pushed from here until the chips have moved (plus a settle) is
    // recorded. Both assertions are exactly ZERO.
    const baselinePushes = await wsPushes(page);
    const fetched = collectRefetches(page);
    await olivia.getByTitle('Rename tag').click();
    await olivia.getByRole('textbox').first().fill(renamed);
    await olivia.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(olivia.getByText(`#${renamed}`)).toBeVisible();

    // No reload, no navigation: the chips move in place — the face
    // chip (no remove button, exact text) and the drawer chip (carries
    // its remove button, so "#…" + "×") both read the NEW name, and
    // the old name is gone from both.
    await expect(
      card(page, 'Seed card 20').getByText(`#${renamed}`, { exact: true }),
    ).toBeVisible();
    await expect(faceChip).toHaveCount(0);
    await expect(drawer.getByText(`#${renamed}`)).toBeVisible();
    await expect(drawerChip).toHaveCount(0);
    expect(page.url()).toContain(`/b/${BOARDS.roadmap}`);
    // Let any late fetch or push land inside the window before judging.
    await page.waitForTimeout(1_500);

    // The half that works today: boardStream folds the row in memory
    // and the chips read the entity store, so the observer's browser
    // fetches exactly nothing.
    const observerFetches = fetched();
    expect(
      observerFetches,
      `board observer refetched during propagation: ${observerFetches.join(' | ')}`,
    ).toEqual([]);
    // The half that does not: the page's own workspaceStream (ws-detail)
    // woke and the server re-ran its full read — the pushed value is the
    // re-fetch's shadow on the wire. THE CRITERION is zero — the hub and
    // every other ws-detail holder must not re-read for a one-row change.
    const pushes = (await wsPushes(page)) - baselinePushes;
    expect(pushes, 'workspaceStream pushed values during propagation').toBe(0);
  } catch (journeyError) {
    failed = true;
    throw journeyError;
  } finally {
    await actorCtx.close().catch(() => {});
    // Restore the seed's name (testing.md: a journey restores what it
    // changed) — in a FRESH owner context: a test timeout tears this
    // test's pages down mid-flight, and the restore must not depend on
    // whatever state they died in. Renaming to the same name is a
    // no-op, so this is safe even when the journey never renamed. A
    // restore that fails on a green journey FAILS the test (a silent
    // rename would poison every later run); a journey failure stays
    // the reported failure.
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
      // Durability: the assert above can be the optimistic echo (the UI
      // reverts silently when the server rejects — see the #154 bug
      // reports). A fresh load re-reads the tag; the restore counts only
      // if the seed name survives it.
      await gotoHydrated(restore, `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`);
      await expect(restore.getByText(`#${TAGS.perf.name}`)).toBeVisible({ timeout: 10_000 });
    } catch (restoreError) {
      if (!failed) throw restoreError;
      console.error('[j6] tag-name restore failed (journey failure reported above):', restoreError);
    } finally {
      await restoreCtx.close();
    }
  }
});

// KNOWN EXPECTED FAILURE — docs/architecture/overview.md → "The
// canonical test today: fails": workspaceStream re-runs its full
// loadWorkspaceDetail read on a tags update (src/lib/workspaces.ts:364)
// — a re-fetch per viewer for a one-row change — and the hub row moves
// only through that re-fetch. This journey asserts the full zero
// criterion anyway; test.fail() keeps CI green until the
// store/consolidation phase removes the workspace refetch. The day the
// journey starts PASSING, delete the test.fail() line and this note.
test('a tag rename reaches the tags hub with zero refetches', async ({ page, browser }) => {
  test.fail();
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const renamed = `e2e-${run}`;

  // Observer: Mia already sitting on the hub (this test's page), with
  // the stream counter installed before the app loads.
  await page.addInitScript(WS_PUSH_INIT);
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/tags`);
  const oldRow = page.locator('a').filter({ hasText: `#${TAGS.perf.name}` });
  await expect(oldRow).toBeVisible();
  // Let the opened streams settle — their initial value pushes
  // included — and read the push baseline AFTER, so a late initial
  // push lands in the baseline, not in the window. The fetch window
  // then opens on a quiet, settled page: anything it catches is the
  // propagation's own shadow, so nothing is excused by pre-window
  // activity.
  await page.waitForTimeout(3_500);
  const baselinePushes = await wsPushes(page);
  const fetched = collectRefetches(page);

  // The actor renames in her own context.
  const actorCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const olivia = await actorCtx.newPage();
  let failed = false;
  try {
    await gotoHydrated(olivia, `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`);
    await expect(olivia.getByTitle('Rename tag')).toBeVisible();
    await olivia.getByTitle('Rename tag').click();
    await olivia.getByRole('textbox').first().fill(renamed);
    await olivia.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(olivia.getByText(`#${renamed}`)).toBeVisible();

    // The row moves on the observer with no reload, no navigation.
    await expect(page.locator('a').filter({ hasText: `#${renamed}` })).toBeVisible({
      timeout: 10_000,
    });
    await expect(oldRow).toHaveCount(0);
    // Let the re-fetch's shadows land inside the window before judging.
    await page.waitForTimeout(2_000);

    // THE CRITERION, zero — not a budget, and nothing is excused by
    // pre-window activity: a settled hub fetches nothing, so whatever
    // the window caught is the propagation's own shadow. The root
    // cause first — workspaceStream re-ran its full read and pushed
    // the value over the open stream — then the shadow the re-ingested
    // detail casts on the wire (the counts liveQuery re-firing,
    // getTagCardCounts).
    const pushes = (await wsPushes(page)) - baselinePushes;
    expect(pushes, 'workspaceStream pushed values during propagation').toBe(0);
    const hubFetched = fetched();
    expect(
      hubFetched,
      `hub observer refetched during propagation: ${hubFetched.join(' | ')}`,
    ).toEqual([]);
  } catch (journeyError) {
    failed = true;
    throw journeyError;
  } finally {
    await actorCtx.close().catch(() => {});
    // Same restore contract as the board journey above.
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
      // Durability: the assert above can be the optimistic echo (the UI
      // reverts silently when the server rejects — see the #154 bug
      // reports). A fresh load re-reads the tag; the restore counts only
      // if the seed name survives it.
      await gotoHydrated(restore, `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`);
      await expect(restore.getByText(`#${TAGS.perf.name}`)).toBeVisible({ timeout: 10_000 });
    } catch (restoreError) {
      if (!failed) throw restoreError;
      console.error('[j6] tag-name restore failed (journey failure reported above):', restoreError);
    } finally {
      await restoreCtx.close();
    }
  }
});
