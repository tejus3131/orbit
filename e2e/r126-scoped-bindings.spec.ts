// r126: the scoped-bindings contract (card #126) — three journeys, one
// negative and two positive, that hold the realtime filters to account.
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
// Journey 3 (the board topic's card-side bindings): 0092 gave the four
// card-side tables (card_assignees, card_tags, card_comments,
// card_counters) a board_id, and this card's client half binds each
// with board_id=eq.<board> — the last unfiltered bindings. A teammate
// assigns and tags a card on the viewer's open board, then removes
// both; every step must land live, in place, with zero refetches.
// Each write's row events (the join row plus its events-log row) land
// inside one 80ms debounce window, so every step asserts exactly one
// stream push. The push alone cannot prove the REMOVALS — the events
// row wakes the topic even if the join-row DELETE is dropped — so the
// removal steps pin the board engine's 20s drift-poll phase first and
// then count that poll's own requests in their fetch logs (the poll
// is revision-gated, 0032: a tiny getBoardRevision cursor first, the
// full getBoardSnapshot only when the revision moved): inside the
// pinned window the chips can only move through the fold. In the
// broken case (a DELETE whose old record cannot evaluate the board_id
// filter — REPLICA IDENTITY DEFAULT) the chips would stick until the
// poll, and the poll's fetch would have to appear in the log before
// any move: the journey fails on either count.
//
// Both journeys count pushes on the wire (SSE `data:` messages on the
// open boardsStream response — the same probe J6 uses for
// workspaceStream), so they measure actual delivery, not the UI's shadow
// of it. Like J6 they need a quiet fabric — a concurrently running
// journey's writes in workspace A would legitimately wake an A viewer —
// hence this file runs in the `chromium-canonical` project, strictly
// after every other journey has finished writing.
import { expect, test, type Browser, type Page } from '@playwright/test';

import { card, gotoHydrated, openWorkspace } from './support/board';
import { signInWithMagicLink } from './support/auth';
import { BEA, BOARDS, TEAMS, WORKSPACE_ALPHA, WORKSPACE_BETA, authFile } from './support/seed';

// Journey 2's viewer rides the default page: Adam, workspace A's admin
// (admins see every A board — a colleague's fresh board must appear).
test.use({ storageState: authFile('admin') });

/** The observer's refetch-class requests, collected while active:
 *  server functions and direct Supabase REST reads. Realtime
 *  websockets are transport, not refetches, and are excluded. The
 *  engines' durable drift poll (POLL_MS = 20s, src/lib/sync.ts —
 *  realtime's silent-death fallback, the drift bound the architecture
 *  keeps on purpose) is excluded by endpoint — getBoardsSnapshot (the
 *  dashboard engine), getBoardSnapshot + getBoardRevision (the board
 *  engine: its refresh is revision-gated, 0032 — the 20s poll's first
 *  read is the tiny revision cursor, and getBoardSnapshot runs only
 *  when the revision moved) and getWorkspaceSnapshot (the ws-detail
 *  engine) — its phase is independent of the writes these journeys
 *  measure, and the viewer writes nothing, so no echo-grace refresh
 *  can fire either. The one exception: with `watchBoardPoll` the board
 *  engine's two requests are COUNTED — journey 3's removal windows
 *  pin that poll's phase first, so inside them the poll's own fetches
 *  are the discriminator (a chip that moved via the poll shows its
 *  fetch; the ws-detail poll stays excluded — workspace detail never
 *  moves a card's chips). */
function collectRefetches(page: Page, watchBoardPoll = false): () => string[] {
  const seen: string[] = [];
  const onRequest = (request: { url: () => string; resourceType: () => string }) => {
    if (request.resourceType() === 'websocket') return;
    const url = request.url();
    if (!url.includes('/_server/') && !url.includes(':54321')) return;
    if (url.includes('getBoardsSnapshot')) return;
    if (!watchBoardPoll && url.includes('getBoardSnapshot')) return;
    if (!watchBoardPoll && url.includes('getBoardRevision')) return;
    if (url.includes('getWorkspaceSnapshot')) return;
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

/** The same probe for the BOARD topic (boardStream — the liveQuery URL
 *  carries the producer's name; 'boardsStream' does not contain
 *  'boardStream', so this matches only the board page's stream). One
 *  debounced fold burst yields one value, so a single join-row write
 *  arrives as exactly one `data:` message. */
const BOARD_PUSH_INIT = `
  window.__boardChunks = [];
  window.__cardTrace = [];
  window.__t0 = Date.now();
  (() => {
    const pushCount = () =>
      (window.__boardChunks.join('').match(/^data:/gm) || []).length;
    const sample = () => {
      try {
        const els = Array.from(document.querySelectorAll('article[data-card]'));
        const c5 = els.find((e) => e.textContent.includes('Seed card 5'));
        const drawer = document.querySelector('aside');
        const drawerChip = drawer
          ? Array.from(drawer.querySelectorAll('[title^="Remove #"]')).length
          : -1;
        const state = c5
          ? [
              'p' + pushCount(),
              c5.textContent.includes('#bug') ? 'bug' : '-',
              Array.from(c5.querySelectorAll('[title^="Assigned to"]'))
                .map((b) => b.title.replace('Assigned to ', ''))
                .join('+') || '-',
              'd' + drawerChip,
            ].join(':')
          : 'no-card';
        const trace = window.__cardTrace;
        if (trace.length === 0 || trace[trace.length - 1][1] !== state)
          trace.push([Date.now() - window.__t0, state]);
      } catch {}
    };
    const orig = window.fetch;
    window.fetch = async (...args) => {
      const res = await orig(...args);
      try {
        if (String(args[0]).includes('boardStream')) {
          const [a, b] = res.body.tee();
          const reader = b.getReader();
          const dec = new TextDecoder();
          (async () => {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              window.__boardChunks.push(dec.decode(value));
              setTimeout(sample, 50);
            }
          })();
          return new Response(a, { headers: res.headers, status: res.status });
        }
      } catch {}
      return res;
    };
    setInterval(sample, 200);
  })();
`;
const boardPushes = (page: Page) =>
  page.evaluate(() => {
    const chunks = (window as unknown as { __boardChunks?: string[] }).__boardChunks ?? [];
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

/** The journeys mutate the seed (a team role, a board, a card's
 *  assignee/tag); each restores in a fresh owner context — including on
 *  failure (the J6 restore rule: strict on success so a dirty seed
 *  surfaces, quiet when the real error is already being reported). A
 *  fresh load also makes the success-path board check durable: the
 *  guard passes only when the database really holds the deleted state,
 *  not the optimistic one. */
async function restoreSeed(
  browser: Browser,
  options: { team?: boolean; boardName?: string; card?: boolean } = {},
): Promise<void> {
  if (!options.team && !options.boardName && !options.card) return;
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
    // Seed card 5 (untagged and unassigned in the seed): journey 3's own
    // removals restore it on success; a failure between assign and
    // untag leaves the row or the tag behind — remove each if present,
    // then the fresh load below is the durable gone-check.
    if (options.card) {
      await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
      await card(page, 'Seed card 5').click();
      const drawer = page.getByRole('complementary');
      await drawer.getByRole('button', { name: '⚙ Settings' }).click();
      const unassign = drawer.getByTitle('Unassign Mia Member');
      if (await unassign.isVisible()) await unassign.click();
      const removeTag = drawer.getByTitle('Remove #bug');
      if (await removeTag.isVisible()) await removeTag.click();
      await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
      await expect(card(page, 'Seed card 5').getByText('#bug', { exact: true })).toHaveCount(0);
      await expect(card(page, 'Seed card 5').getByTitle(/^Assigned to /)).toHaveCount(0);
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

test('a teammate’s untag and unassign land live on the open board', async ({ page, browser }) => {
  test.setTimeout(150_000);

  // The viewer: Adam on the open Roadmap board — no drawer, so the only
  // engine polls are the board engine's and the ws-detail engine's
  // (both excluded above as drift). The push probe is installed before
  // the app loads.
  await page.addInitScript(BOARD_PUSH_INIT);
  // WIP DIAGNOSTICS: the viewer's engine-level requests — whether his
  // page ever left the fold path is half of the discrimination.
  page.on('response', (response) => {
    const name = response.url().split('/').pop()?.split('?')[0] ?? '';
    if (/getBoardSnapshot|getBoardRevision|getBoardsSnapshot/.test(name))
      console.log(`[diag] viewer ${response.status()} ${name}`);
  });
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(card(page, 'Seed card 5')).toBeVisible();
  // The face starts clean: the seed's tag/assignee formulas skip card 5
  // (5 % 4 ≠ 0, 5 % 7 ≠ 0) — the arrivals below can only be the folds.
  await expect(card(page, 'Seed card 5').getByText('#bug', { exact: true })).toHaveCount(0);
  await expect(card(page, 'Seed card 5').getByTitle(/^Assigned to /)).toHaveCount(0);
  // Let the opened streams settle — initial value pushes included — so
  // the push baselines below start quiet (the J6 settle).
  await page.waitForTimeout(3_500);
  let basePushes = await boardPushes(page);

  // The actor: Olivia (owner) assigns Mia and tags #bug on the same
  // card from her own context, then removes both. The removals are the
  // journey's point: each is a single join-row DELETE — the only wake
  // the topic can get for it (updateCard logs no events row for an
  // assignee or tag change) — so the push count is the binding's own
  // proof.
  const actorCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const olivia = await actorCtx.newPage();
  // WIP DIAGNOSTICS (wip commit — removed with the explanation): the
  // actor page's server responses and stream pushes, logged so a hang
  // explains itself instead of eating the whole budget. The push counter
  // is the same probe the viewer uses, pointed at the actor's stream:
  // if her own writes never push back to her, the author's echo (and
  // her op retirement) is what broke.
  await olivia.addInitScript(BOARD_PUSH_INIT);
  olivia.on('response', (response) => {
    const url = response.url();
    if (!url.includes('/_server/')) return;
    const name = url.split('/').pop()?.split('?')[0] ?? url;
    if (response.status() >= 400) {
      void response
        .text()
        .then((body) =>
          console.log(`[diag] actor ${response.status()} ${name} :: ${body.slice(0, 200)}`),
        )
        .catch(() => {});
    } else {
      console.log(`[diag] actor 200 ${name}`);
    }
  });
  olivia.on('pageerror', (error) =>
    console.log('[diag] actor pageerror:', String(error).slice(0, 300)),
  );
  olivia.on('console', (message) => {
    if (message.type() === 'error')
      console.log('[diag] actor console:', message.text().slice(0, 300));
  });
  let failed = false;
  try {
    await gotoHydrated(olivia, `/b/${BOARDS.roadmap}`);
    await card(olivia, 'Seed card 5').click();
    const actorDrawer = olivia.getByRole('complementary');
    await actorDrawer.getByRole('button', { name: '⚙ Settings' }).click();

    await test.step('the assign lands live (card_assignees, board_id filter)', async () => {
      const fetched = collectRefetches(page);
      await actorDrawer.getByRole('button', { name: '+ Assign' }).click();
      await actorDrawer.getByRole('button', { name: /Mia Member/ }).click();
      await expect(actorDrawer.getByTitle('Unassign Mia Member')).toBeVisible();
      // The avatar's title carries the member's name — the fold applied
      // on the viewer's side, in place, no navigation.
      await expect(card(page, 'Seed card 5').getByTitle('Assigned to Mia Member')).toBeVisible();
      await page.waitForTimeout(1_500);
      const pushes = (await boardPushes(page)) - basePushes;
      expect(pushes, 'the assign arrived as exactly one stream push').toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
      basePushes = await boardPushes(page);
    });

    await test.step('the tag lands live (card_tags, board_id filter)', async () => {
      const fetched = collectRefetches(page);
      // Close the assign picker first — its dropdown overlays the rows
      // below it while open.
      await actorDrawer.getByRole('button', { name: '+ Assign' }).click();
      const tagInput = actorDrawer.getByPlaceholder('+ tag…');
      await tagInput.fill('bug');
      await tagInput.press('Enter');
      await expect(actorDrawer.getByTitle('Remove #bug')).toBeVisible();
      await expect(card(page, 'Seed card 5').getByText('#bug', { exact: true })).toBeVisible();
      await page.waitForTimeout(1_500);
      const pushes = (await boardPushes(page)) - basePushes;
      expect(pushes, 'the tag arrived as exactly one stream push').toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
      basePushes = await boardPushes(page);
    });

    // Pin the board engine's drift-poll phase before the removals. The
    // poll is revision-gated (0032): what fires every 20s is the tiny
    // getBoardRevision cursor read — getBoardSnapshot only follows when
    // the revision moved — so THIS is the request to pin on. The wait
    // ends on one, the next is ~20s out, and neither removal window
    // below can contain a poll. From here the collectors count the
    // poll's own requests (collectRefetches(…, true)): inside the
    // pinned window a chip can only move through the fold — a dropped
    // DELETE would have to wait for the poll, whose cursor read (and,
    // once the write's revision bump is seen, the full snapshot) would
    // appear in the log before any move.
    await page.waitForRequest((request) => request.url().includes('getBoardRevision'), {
      timeout: 30_000,
    });

    await test.step('the unassign lands live (a DELETE through replica identity full)', async () => {
      const fetched = collectRefetches(page, true);
      await actorDrawer.getByTitle('Unassign Mia Member').click();
      await expect(actorDrawer.getByTitle('Unassign Mia Member')).toHaveCount(0);
      await expect(card(page, 'Seed card 5').getByTitle('Assigned to Mia Member')).toHaveCount(0);
      await page.waitForTimeout(1_500);
      const pushes = (await boardPushes(page)) - basePushes;
      expect(pushes, 'the unassign arrived as exactly one stream push').toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
      basePushes = await boardPushes(page);
    });

    await test.step('the untag lands live (a DELETE through replica identity full)', async () => {
      // WIP DIAGNOSTICS: dump what the stuck locator actually sees —
      // counts (scoped + page), visibility, bounding box, the toast
      // stack, and the actor's stream-push count — then a bounded
      // click whose error prints Playwright's actionability call log
      // (the default timeout burned the whole budget waiting).
      const chip = actorDrawer.getByTitle('Remove #bug');
      console.log('[diag] pre-click dump —');
      console.log('[diag]   complementary count:', await olivia.getByRole('complementary').count());
      console.log('[diag]   Remove #bug scoped count:', await chip.count());
      console.log(
        '[diag]   Remove #bug page count:',
        await olivia.getByTitle('Remove #bug').count(),
      );
      if ((await chip.count()) > 0) {
        console.log('[diag]   visible:', await chip.first().isVisible());
        console.log('[diag]   enabled:', await chip.first().isEnabled());
        console.log('[diag]   boundingBox:', await chip.first().boundingBox());
      }
      const toastText = await olivia
        .locator('.fixed.bottom-4.right-4')
        .innerText()
        .catch(() => '(no toast)');
      console.log('[diag]   toasts:', toastText.replace(/\n/g, ' | ').slice(0, 200));
      console.log(
        '[diag]   actor stream pushes so far:',
        await boardPushes(olivia),
        '(writes so far: assign, tag, unassign)',
      );
      console.log(
        '[diag]   viewer #bug chip count:',
        await card(page, 'Seed card 5').getByText('#bug', { exact: true }).count(),
        '| viewer avatar count:',
        await card(page, 'Seed card 5')
          .getByTitle(/^Assigned to /)
          .count(),
        '| viewer pushes:',
        await boardPushes(page),
      );
      console.log(
        '[diag]   drawer text head:',
        (await actorDrawer.innerText().catch(() => '(drawer gone)'))
          .replace(/\n/g, ' | ')
          .slice(0, 400),
      );
      const traceOf = async (p: Page, who: string) => {
        const trace = await p
          .evaluate(() =>
            JSON.stringify((window as unknown as { __cardTrace?: unknown[] }).__cardTrace ?? []),
          )
          .catch(() => '(evaluate failed)');
        console.log(`[diag]   ${who} per-push card 5 trace:`, trace);
      };
      await traceOf(page, 'viewer');
      await traceOf(olivia, 'actor');
      const fetched = collectRefetches(page, true);
      try {
        await chip.click({ timeout: 20_000 });
      } catch (error) {
        console.log('[diag] click failed with:', String(error).slice(0, 1500));
        throw error;
      }
      await expect(actorDrawer.getByTitle('Remove #bug')).toHaveCount(0);
      await expect(card(page, 'Seed card 5').getByText('#bug', { exact: true })).toHaveCount(0);
      await page.waitForTimeout(1_500);
      const pushes = (await boardPushes(page)) - basePushes;
      expect(pushes, 'the untag arrived as exactly one stream push').toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
    });

    // No navigation at any point — every arrival was a fold.
    expect(page.url()).toContain(`/b/${BOARDS.roadmap}`);
  } catch (error) {
    failed = true;
    // WIP DIAGNOSTICS: dump both pages' chip timelines on any failure —
    // the trace says which push (pN) flipped the state.
    for (const [p, who] of [
      [page, 'viewer'],
      [olivia, 'actor'],
    ] as const) {
      const trace = await p
        .evaluate(() =>
          JSON.stringify((window as unknown as { __cardTrace?: unknown[] }).__cardTrace ?? []),
        )
        .catch(() => '(gone)');
      console.log(`[diag] ${who} chip timeline:`, trace);
    }
    throw error;
  } finally {
    await actorCtx.close().catch(() => {});
    // The journey's own removals restore the card on success; the
    // restore's fresh load is the durable gone-check either way.
    if (process.env.R126_NO_RESTORE) {
      // WIP forensics: leave the dirty seed in place so the post-run
      // psql reads the exact rows the failure left behind (this branch
      // goes away with the explanation commit).
      console.log('[diag] R126_NO_RESTORE set — seed left dirty for forensics');
    } else if (failed) {
      await restoreSeed(browser, { card: true }).catch(() => {});
    } else {
      await restoreSeed(browser, { card: true });
    }
  }
});
