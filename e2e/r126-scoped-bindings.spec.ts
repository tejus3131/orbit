// r126: the scoped-bindings contract (card #126) — two journeys, one
// negative and one positive, that hold the realtime filters to account.
//
// boardsStream's bindings used to be unfiltered: every boards /
// board_access / workspace_members / teams / team_members /
// board_team_access change anywhere was RLS-checked against every
// connected viewer and woke every one of them (the free-tier refetch
// storm, audit A-32 — and any team_members write anywhere resynced every
// open dashboard). #126 scopes every binding to the viewer:
// workspace-shaped rows to the viewer's own workspaces, membership rows
// to their own user id — 0092 denormalized workspace_id onto the join
// tables so those filters can exist at all.
//
// Journey 1 (isolation): a viewer of workspace B watches her dashboard
// while a teammate writes in workspace A — a team-member role flip, a
// board create, a board delete. None of it may reach her: zero
// boardsStream pushes (a re-snapshot's only browser-side shadow — the
// read itself happens server-side inside the already-open stream) and
// zero refetches, with her own list still live and correct. The bindings
// are the viewer's, so a workspace she does not belong to is invisible
// to her channel.
//
// Journey 2 (arrival): the same writes inside the VIEWER'S workspace
// must still arrive — live, in place, and exactly once. A board another
// person creates appears on the viewer's dashboard without a navigation,
// as exactly ONE stream push (the workspace relay deliberately does not
// apply board-created — the durable, RLS-filtered stream is the
// delivery, so the appearance itself proves the scoped binding); the
// delete that follows arrives as one push too, which is only possible
// because 0092 set boards REPLICA IDENTITY FULL — at DEFAULT identity a
// DELETE's old record carries only the primary key, the workspace
// filter cannot evaluate, and the event is dropped (#232's bug class).
//
// Both journeys count pushes on the wire (SSE `data:` messages on the
// open boardsStream response — the same probe J6 uses for
// workspaceStream), so they measure actual delivery, not the UI's shadow
// of it. Like J6 they need a quiet fabric — a concurrently running
// journey's writes in workspace A would legitimately wake an A viewer —
// hence this file runs in the `chromium-canonical` project, strictly
// after every other journey has finished writing.
import { expect, test, type Browser, type Page } from '@playwright/test';

import { gotoHydrated, openWorkspace } from './support/board';
import { signInWithMagicLink } from './support/auth';
import { BEA, TEAMS, WORKSPACE_ALPHA, WORKSPACE_BETA, authFile } from './support/seed';

// Journey 2's viewer rides the default page: Adam, workspace A's admin
// (admins see every A board — a colleague's fresh board must appear).
test.use({ storageState: authFile('admin') });

/** The observer's refetch-class requests, collected while active:
 *  server functions and direct Supabase REST reads. Realtime
 *  websockets are transport, not refetches, and are excluded. The
 *  engine's durable drift poll (POLL_MS = 20s, src/lib/sync.ts —
 *  realtime's silent-death fallback, the drift bound the architecture
 *  keeps on purpose) is excluded by endpoint: its phase is independent
 *  of the writes these journeys measure, and the viewer writes nothing,
 *  so no echo-grace refresh can fire either. */
function collectRefetches(page: Page): () => string[] {
  const seen: string[] = [];
  const onRequest = (request: { url: () => string; resourceType: () => string }) => {
    if (request.resourceType() === 'websocket') return;
    const url = request.url();
    if (!url.includes('/_server/') && !url.includes(':54321')) return;
    if (url.includes('getBoardsSnapshot')) return;
    seen.push(url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]);
  };
  page.on('request', onRequest);
  return () => {
    page.off('request', onRequest);
    return seen;
  };
}

/** Init-script counter for boardsStream's pushed values (SSE `data:`
 *  messages on the open live response — the re-snapshot's only
 *  browser-side shadow; see J6 for the pattern's rationale). */
const BOARDS_PUSH_INIT = `
  window.__boardsChunks = [];
  (() => {
    const orig = window.fetch;
    window.fetch = async (...args) => {
      const res = await orig(...args);
      try {
        if (String(args[0]).includes('boardsStream')) {
          const [a, b] = res.body.tee();
          const reader = b.getReader();
          const dec = new TextDecoder();
          (async () => {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              window.__boardsChunks.push(dec.decode(value));
            }
          })();
          return new Response(a, { headers: res.headers, status: res.status });
        }
      } catch {}
      return res;
    };
  })();
`;
const boardsPushes = (page: Page) =>
  page.evaluate(() => {
    const chunks = (window as unknown as { __boardsChunks?: string[] }).__boardsChunks ?? [];
    return (chunks.join('').match(/^data:/gm) ?? []).length;
  });

/** The device's workspace choice, as `switchWorkspace` would have set it —
 *  the ob_ws cookie is what makes a workspace current (no server state). */
async function choseWorkspace(page: Page, workspaceId: string): Promise<void> {
  await page
    .context()
    .addCookies([
      { name: 'ob_ws', value: workspaceId, url: 'http://localhost:3000', sameSite: 'Lax' },
    ]);
}

/** Create a board on the actor's dashboard (workspace A), through the
 *  same UI a person uses. */
async function createBoard(page: Page, boardName: string): Promise<void> {
  await page.getByRole('button', { name: '+ New board' }).click();
  await page.getByPlaceholder('Q4 launch, Bug triage…').fill(boardName);
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page.getByRole('link', { name: boardName })).toBeVisible();
}

/** Delete a board card from the dashboard (owner × → Delete?). The ×
 *  is `hidden` until the card's `group-hover` — and click() waits for
 *  visibility BEFORE moving the mouse, so it can never reveal the
 *  button itself: hover the card first. */
async function deleteBoardCard(page: Page, boardName: string): Promise<void> {
  const boardCard = page.locator('li').filter({ hasText: boardName });
  await boardCard.hover();
  await boardCard.getByTitle('Delete board').click();
  await boardCard.getByRole('button', { name: 'Delete?' }).click();
  await expect(page.getByRole('link', { name: boardName })).toHaveCount(0);
}

/** The journeys mutate the seed (a team role, a board); each restores in
 *  a fresh owner context — including on failure (the J6 restore rule:
 *  strict on success so a dirty seed surfaces, quiet when the real
 *  error is already being reported). A fresh load also makes the
 *  success-path board check durable: the guard passes only when the
 *  database really holds the deleted state, not the optimistic one. */
async function restoreSeed(
  browser: Browser,
  options: { team?: boolean; boardName?: string } = {},
): Promise<void> {
  if (!options.team && !options.boardName) return;
  const ctx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await ctx.newPage();
  try {
    // The team role: demote Adam back to a normal member if a journey
    // left him a team admin.
    if (options.team) {
      await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/t/${TEAMS.platform}`);
      const adamRow = page.locator('li').filter({ hasText: 'Adam Admin' });
      const demote = adamRow.getByTitle('Make a normal member');
      if (await demote.isVisible()) {
        await demote.click();
        await expect(demote).toHaveCount(0);
      }
    }
    // The noise board: delete it if a journey died between create and
    // delete; either way a fresh load must no longer list it. (The × is
    // hover-only — reveal it before asking whether it's there.)
    if (options.boardName) {
      await openWorkspace(page, 'Seed Alpha');
      const boardCard = page.locator('li').filter({ hasText: options.boardName });
      if ((await boardCard.count()) > 0) {
        await boardCard.hover();
        const deleteBoard = boardCard.getByTitle('Delete board');
        if (await deleteBoard.isVisible()) {
          await deleteBoard.click();
          await boardCard.getByRole('button', { name: 'Delete?' }).click();
        }
      }
      await expect(page.getByRole('link', { name: options.boardName })).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
}

test('workspace A noise never reaches a workspace B viewer', async ({ browser }) => {
  // Two live contexts, realtime propagation waits, a magic-link sign-in
  // and a fresh-context restore — this journey earns a wider budget.
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const boardName = `E2E noise ${run}`;

  // The viewer: Bea, owner of workspace B (and member of nothing else —
  // Mia belongs to both workspaces, so her bindings legitimately span
  // A; Bea's do not, which is exactly what this journey asserts).
  // storageState must be overridden to EMPTY: a raw browser.newContext()
  // inherits the use: context options (this file rides Adam's state for
  // journey 2), and the magic link below must be the only session this
  // context ever had.
  const viewerCtx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    serviceWorkers: 'block',
  });
  const page = await viewerCtx.newPage();
  await page.addInitScript(BOARDS_PUSH_INIT);
  await choseWorkspace(page, WORKSPACE_BETA);
  await signInWithMagicLink(page, BEA.email);
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: 'Beta board' })).toBeVisible();
  // Let the opened streams settle — initial value pushes included — so
  // the baselines below start on a quiet page and nothing is excused by
  // load-time activity (the J6 settle).
  await page.waitForTimeout(3_500);
  const baselinePushes = await boardsPushes(page);
  const fetched = collectRefetches(page);

  // The actor: Olivia writes in workspace A — a team-member role flip,
  // a board create, a board delete. All three used to wake EVERY
  // dashboard in the project.
  const actorCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const olivia = await actorCtx.newPage();
  let failed = false;
  try {
    await test.step('a team_members write in A', async () => {
      await gotoHydrated(olivia, `/w/${WORKSPACE_ALPHA}/t/${TEAMS.platform}`);
      const adamRow = olivia.locator('li').filter({ hasText: 'Adam Admin' });
      await expect(adamRow).toBeVisible();
      await adamRow.getByTitle('Make a team admin').click();
      // The team page rides the ws-detail engine: the demote button
      // appearing IS the scoped workspaceStream push landing (0092's
      // team_members.workspace_id delivered this).
      await expect(adamRow.getByTitle('Make a normal member')).toBeVisible();
    });

    await test.step('a board create and delete in A', async () => {
      await openWorkspace(olivia, 'Seed Alpha');
      await createBoard(olivia, boardName);
      await deleteBoardCard(olivia, boardName);
    });

    // Let any (wrong) propagation land inside the window before judging.
    await page.waitForTimeout(2_500);
    const pushes = (await boardsPushes(page)) - baselinePushes;
    expect(pushes, 'boardsStream pushed values during workspace A noise').toBe(0);
    const refetches = fetched();
    expect(
      refetches,
      `workspace B viewer refetched during workspace A noise: ${refetches.join(' | ')}`,
    ).toEqual([]);
    // Her own workspace stayed live and correct throughout.
    await expect(page.getByRole('link', { name: 'Beta board' })).toBeVisible();
    await expect(page.locator('main')).toHaveCount(1);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    await actorCtx.close().catch(() => {});
    await viewerCtx.close().catch(() => {});
    // The demote (another A write) runs AFTER the window is judged. On
    // success the noise board was deleted in-journey; the fresh-load
    // check still guards that the delete was durable.
    if (failed) await restoreSeed(browser, { team: true, boardName }).catch(() => {});
    else await restoreSeed(browser, { team: true, boardName });
  }
});

test('a teammate’s board change reaches the dashboard live, exactly once', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const boardName = `E2E live ${run}`;

  // The viewer: Adam on his workspace A dashboard. The push counter is
  // installed before the app loads.
  await page.addInitScript(BOARDS_PUSH_INIT);
  await choseWorkspace(page, WORKSPACE_ALPHA);
  await gotoHydrated(page, '/');
  await expect(page.getByRole('link', { name: 'Roadmap' })).toBeVisible();
  await page.waitForTimeout(3_500);
  const baselinePushes = await boardsPushes(page);

  // The actor: Olivia, in her own context, writes in the SAME workspace.
  const actorCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const olivia = await actorCtx.newPage();
  let failed = false;
  try {
    await test.step('a board created by a teammate appears live', async () => {
      const fetched = collectRefetches(page);
      const urlBefore = page.url();
      await openWorkspace(olivia, 'Seed Alpha');
      await olivia.getByRole('button', { name: '+ New board' }).click();
      await olivia.getByPlaceholder('Q4 launch, Bug triage…').fill(boardName);
      await olivia.getByRole('button', { name: 'Create board' }).click();
      // The appearance is the delivery: board-created is deliberately
      // NOT applied from the relay — only the durable, RLS-filtered
      // stream can put it on Adam's list.
      await expect(page.getByRole('link', { name: boardName })).toBeVisible();
      expect(page.url(), 'no navigation — the list moved in place').toBe(urlBefore);
      // Let any late push land inside the window before judging: the
      // create is exactly one wake → one re-snapshot → one push.
      await page.waitForTimeout(1_500);
      const pushes = (await boardsPushes(page)) - baselinePushes;
      expect(pushes, 'the create arrived as exactly one stream push').toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
    });

    await test.step('the delete arrives too (replica identity full)', async () => {
      const baseAfterCreate = await boardsPushes(page);
      const fetched = collectRefetches(page);
      await deleteBoardCard(olivia, boardName);
      await expect(page.getByRole('link', { name: boardName })).toHaveCount(0);
      await page.waitForTimeout(1_500);
      // The DELETE's old record must carry workspace_id for the filter
      // to evaluate — 0092 set boards REPLICA IDENTITY FULL for exactly
      // this; at DEFAULT identity the event is dropped and the count
      // stays 0 (the relay would still remove the row, so the PUSH is
      // the binding's own proof).
      const pushes = (await boardsPushes(page)) - baseAfterCreate;
      expect(pushes, 'the delete arrived as exactly one stream push').toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
    });
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    await actorCtx.close().catch(() => {});
    // No team write here; the board restore also serves as the durable
    // gone-check on success (a fresh load must not list it).
    if (failed) await restoreSeed(browser, { boardName }).catch(() => {});
    else await restoreSeed(browser, { boardName });
  }
});
