// J6: the canonical test from docs/architecture/ui-data.md — a ONE-ROW
// change (a tag rename, done by another person in another browser
// context) updates every visible chip in one frame, with ZERO
// refetches: every surface resolves the name from the entity store.
//
// How a rename propagates (card #243 closed the last gaps):
// - the BOARD surfaces (card face + open drawer) move through
//   boardStream's in-memory fold — the fold's tag-upsert renames the
//   chips in memory, and since #243 they land live under the fold's new
//   card identities. The open drawer re-arms nothing (#244 keyed the
//   drawer's re-arm points on the resolved id as a memo).
// - the HUB rows and every other store reader move through the
//   workspace relay's targeted `tag-changed` op (the server-confirmed
//   row, announced by the author's save): one entity-store write, one
//   frame. workspaceStream itself binds tags INSERTs only — a rename
//   never wakes it, so the workspace-wide re-read+re-push is gone.
// - the hub's counts query keys on the tag ID set (one string): a
//   rename re-creates the rows but not the ids, so it does not re-fire.
//
// Both journeys measure fetches on a shared realtime fabric, so they
// run in the `chromium-canonical` Playwright project, strictly after
// every other journey (playwright.config.ts): a concurrent journey's
// writes legitimately resync open observers (J4 writes chat on the
// very board J6 observes), and those fetches would read as
// propagation refetches that are not. (#126 scoped the bindings, so
// cross-workspace writes no longer resync strangers — but a
// same-workspace write still legitimately wakes a same-workspace
// observer.) That includes r126: its noise journey writes
// team_members and board rows in THIS workspace, and this file's
// rename wakes r126's board topic through the board stream's `tags`
// binding — so the two files serialize as a project chain, r126
// strictly after J6, and may never overlap on the shared stack.
import { expect, test, type Browser, type Page } from '@playwright/test';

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
 *  messages). The stream is a live producer: any value it pushes after
 *  its initial snapshot is a re-read's shadow on the wire — the only one
 *  a server-side re-read casts (collectRefetches cannot see the read
 *  itself). A push during propagation means some bound change re-ran the
 *  workspace read; the journeys assert ZERO. */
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

// J6's restore cannot live inside either journey body: a restore error
// must fail independently, not masquerade as a propagation failure.
// These ordinary isolation checks run after each mutating journey,
// restore in a fresh owner context, and fail if the seed cannot be made
// durable.
async function restorePerfTag(browser: Browser): Promise<void> {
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
    // A same-page assertion can see only the optimistic write. A fresh
    // load makes this guard pass only when the database holds the seed name.
    await gotoHydrated(restore, `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`);
    await expect(restore.getByText(`#${TAGS.perf.name}`)).toBeVisible({ timeout: 10_000 });
  } finally {
    await restoreCtx.close();
  }
}

test('a tag rename reaches the board chips with zero refetches', async ({ page, browser }) => {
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
  let failed = false;
  const actorCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const olivia = await actorCtx.newPage();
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

    // The whole criterion, both halves: boardStream folds the row and
    // (#243) the rename lands live under new identities, so the chips
    // repaint with zero fetches of their own — and the open drawer
    // re-arms nothing on that write since #244 (the resolved id rides a
    // memo). The page's own workspaceStream (ws-detail) stays quiet too:
    // it binds tag INSERTs only (#243), so a rename wakes nothing — the
    // wire shows no pushed value, the browser no fetch.
    const observerFetches = fetched();
    expect(
      observerFetches,
      `board observer refetched during propagation: ${observerFetches.join(' | ')}`,
    ).toEqual([]);
    const pushes = (await wsPushes(page)) - baselinePushes;
    expect(pushes, 'workspaceStream pushed values during propagation').toBe(0);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    await actorCtx.close().catch(() => {});
    // A CI retry (retries: 1) must start from the seed, not from this
    // attempt's rename — the standalone restore test below runs only
    // after the whole file, never between attempt and retry. The
    // restore error is swallowed so it cannot masquerade as a
    // propagation failure; the restore test still fails independently
    // if the seed is stuck.
    if (failed) await restorePerfTag(browser).catch(() => {});
  }
});

test('J6 board journey restores the perf-tag seed', async ({ browser }) => {
  await restorePerfTag(browser);
});

test('a tag rename reaches the tags hub with zero refetches', async ({ page, browser }) => {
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
  let failed = false;
  const actorCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const olivia = await actorCtx.newPage();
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
    // Let any late fetch or push land inside the window before judging.
    await page.waitForTimeout(2_000);

    // THE CRITERION, zero — not a budget, and nothing is excused by
    // pre-window activity: a settled hub fetches nothing, so whatever
    // the window caught is the propagation's own shadow. The row moved
    // through the relay's targeted `tag-changed` op (one entity-store
    // write), and the counts query keyed on the unchanged id set did
    // not re-fire — the stream never woke for the rename (#243).
    const pushes = (await wsPushes(page)) - baselinePushes;
    expect(pushes, 'workspaceStream pushed values during propagation').toBe(0);
    const hubFetched = fetched();
    expect(
      hubFetched,
      `hub observer refetched during propagation: ${hubFetched.join(' | ')}`,
    ).toEqual([]);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    await actorCtx.close().catch(() => {});
    // Same retry contract as the board journey: restore the seed so a
    // CI retry starts clean; swallow the restore error so the
    // propagation failure stays the reported one.
    if (failed) await restorePerfTag(browser).catch(() => {});
  }
});

test('J6 tags-hub journey restores the perf-tag seed', async ({ browser }) => {
  await restorePerfTag(browser);
});
