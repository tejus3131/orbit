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
// to their own user id — 0095 denormalized workspace_id onto the join
// tables so those filters can exist at all.
//
// Journey 1 (isolation): a viewer of workspace B watches her dashboard
// while a teammate writes in workspace A — a team-member role flip, a
// board create, a board delete. None of it may reach her: zero
// envelopes on her realtime socket (watchEnvelopes — the rt v2 wire,
// #296) and zero refetches, with her own list still live and correct. The bindings
// are the viewer's, so a workspace she does not belong to is invisible
// to her channel.
//
// Journey 1b (the snapshot count — the card's remaining acceptance
// criterion, "a team change in workspace A causes 0 snapshots for
// viewers of workspace B"): the same two-context shape, judged on
// SNAPSHOTS. The journey asserts both shadows zero: the envelopes
// (journey 1's probe) and any client-initiated
// snapshot fetch (collectSnapshots — the drift poll's getBoardsSnapshot
// INCLUDED, its phase pinned first so the measured window cannot
// contain a legitimate poll). Zero on both counts is the complete
// browser-side proof that zero snapshots reached the viewer; a
// server-side logcursor count would measure attempts, not delivery.
// (The pin comes before the actor exists: the actor's setup and writes
// must both fit the ~20s gap, and a page that idles through a pin meets
// its own 20s poll — or a hidden-tab rAF freeze — mid-journey.)
//
// Journey 2 (arrival): the same writes inside the VIEWER'S workspace
// must still arrive — live, in place, and exactly once. A board another
// person creates appears on the viewer's dashboard without a navigation,
// as exactly ONE `board` envelope (an id-only notice, ADR-0030 D2) and
// the transport's one targeted RLS read of that row; the retire that
// follows (#268: an UPDATE) arrives the same way.
//
// Journey 3 (the board topic's card-side bindings): 0095 gave the four
// card-side tables (card_assignees, card_tags, card_comments,
// card_counters) a board_id, and this card's client half binds each
// with board_id=eq.<board> — the last unfiltered bindings. A teammate
// assigns and tags a card on the viewer's open board, then removes
// both; every step must land live, in place, with zero refetches.
// Every step asserts exactly one envelope of its join-row entity
// (card_assignee / card_tag). The count alone cannot prove the
// REMOVALS' fold — so the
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
// Every journey counts envelopes on the wire, so they measure actual
// delivery, not the UI's shadow of it. Like J6 they need a quiet fabric — a concurrently running
// journey's writes in workspace A would legitimately wake an A viewer —
// hence this file runs in its own `chromium-canonical-bindings` project,
// strictly after every other journey has finished writing, J6's
// canonical journeys included (this file's noise writes wake J6's
// observers, and J6's rename reaches this file's board topic).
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
 *  engines' durable drift poll (POLL_MS = 20s, src/lib/sync/engine.ts —
 *  realtime's silent-death fallback, the drift bound the architecture
 *  keeps on purpose) is excluded by endpoint — getBoardsSnapshot (the
 *  dashboard engine), getBoardSnapshot + getBoardRevision (the board
 *  engine: its refresh is revision-gated, 0032 — the 20s poll's first
 *  read is the tiny revision cursor, and getBoardSnapshot runs only
 *  when the revision moved) and getWorkspaceSnapshot + getWorkspaceRevision
 *  (the ws-detail engine, the same revision-gated shape — #308; the
 *  cursor read is the poll's tick, the snapshot runs only when the
 *  workspace revision moved) — its phase is independent of the writes
 *  these journeys measure, and the viewer writes nothing, so no
 *  echo-grace refresh can fire either. The one exception: with `watchBoardPoll` the board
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
    if (url.includes('getWorkspaceRevision')) return;
    // The rt v2 transport's version reads (the board's 60s rotate poll, the
    // presence/relay poll): bookkeeping, not a data refetch. A rotate only
    // renames the topic; rows still arrive through the envelopes.
    if (url.includes('realtime_topic_versions')) return;
    seen.push(url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]);
  };
  page.on('request', onRequest);
  return () => {
    page.off('request', onRequest);
    return seen;
  };
}

/** The observer's SNAPSHOT fetches — every client-initiated read of a
 *  whole snapshot (getBoardsSnapshot, getBoardSnapshot,
 *  getWorkspaceSnapshot). Unlike collectRefetches it deliberately COUNTS
 *  the engines' 20s drift poll: the snapshot-count journey pins the
 *  poll's phase first (one fetch observed → the next ~20s out), so
 *  inside the measured window any snapshot fetch at all is propagation,
 *  never drift. Each call DRAINS: it returns what it saw since the last
 *  call and clears — the pinned poll's own fetch must not leak into the
 *  window's judgment. */
function collectSnapshots(page: Page): () => string[] {
  const seen: string[] = [];
  const onRequest = (request: { url: () => string; resourceType: () => string }) => {
    if (request.resourceType() === 'websocket') return;
    const url = request.url();
    if (!url.includes('/_server/') && !url.includes(':54321')) return;
    if (!url.includes('Snapshot')) return;
    seen.push(url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]);
  };
  page.on('request', onRequest);
  return () => {
    page.off('request', onRequest);
    return seen.splice(0);
  };
}

/** The rt v2 wire's shadow (#296 retired the SSE streams the browser
 *  used to hold): every broadcast envelope ({entity, id, op, …}, one per
 *  changed row) the page's realtime socket receives — actual delivery,
 *  not the UI's shadow of it. Attach before the app loads; the reader
 *  counts the envelopes seen so far, of one entity or (no argument) any. */
function watchEnvelopes(page: Page): (entity?: string) => number {
  const seen: string[] = [];
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
      const text = typeof payload === 'string' ? payload : payload.toString('utf8');
      for (const match of text.matchAll(/"entity"\s*:\s*"([a-z_]+)"/g)) seen.push(match[1]!);
    });
  });
  return (entity) => seen.filter((seenEntity) => !entity || seenEntity === entity).length;
}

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

/** Retire a board card from the dashboard (owner × → Retire?). The ×
 *  is `hidden` until the card's `group-hover` — and click() waits for
 *  visibility BEFORE moving the mouse, so it can never reveal the
 *  button itself: hover the card first. #268 — retire replaced delete;
 *  a journey's fresh board holds no cards, so the precondition holds. */
async function retireBoardCard(page: Page, boardName: string): Promise<void> {
  const boardCard = page.locator('li').filter({ hasText: boardName });
  await boardCard.hover();
  await boardCard.getByTitle('Retire board').click();
  await boardCard.getByRole('button', { name: 'Retire?' }).click();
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
    // left him a team admin. The members list renders AFTER hydration
    // (the ws-detail query streams in), so the row's own controls must
    // be waited for — an instant isVisible() here raced the render,
    // silently skipped the demote and left the seed with Adam promoted
    // (the leak the r126 snapshot journey hung on).
    if (options.team) {
      await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}/t/${TEAMS.platform}`);
      const adamRow = page.locator('li').filter({ hasText: 'Adam Admin' });
      const demote = adamRow.getByTitle('Make a normal member');
      const promote = adamRow.getByTitle('Make a team admin');
      await expect(promote.or(demote).first()).toBeVisible();
      if (await demote.isVisible()) {
        await demote.click();
        await expect(demote).toHaveCount(0);
      }
    }
    // The noise board: retire it if a journey died between create and
    // retire; either way a fresh load must no longer list it (retired
    // boards leave the dashboard). (The × is hover-only — reveal it
    // before asking whether it's there.)
    if (options.boardName) {
      await openWorkspace(page, 'Seed Alpha');
      const boardCard = page.locator('li').filter({ hasText: options.boardName });
      if ((await boardCard.count()) > 0) {
        await boardCard.hover();
        const retireBoard = boardCard.getByTitle('Retire board');
        if (await retireBoard.isVisible()) {
          await retireBoard.click();
          await boardCard.getByRole('button', { name: 'Retire?' }).click();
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
  const envelopes = watchEnvelopes(page);
  await choseWorkspace(page, WORKSPACE_BETA);
  await signInWithMagicLink(page, BEA.email);
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: 'Beta board' })).toBeVisible();
  // Let the opened topics settle — initial activity included — so
  // the baselines below start on a quiet page and nothing is excused by
  // load-time activity (the J6 settle).
  await page.waitForTimeout(3_500);
  const baseline = envelopes();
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
      // appearing IS the scoped workspaceStream push landing (0095's
      // team_members.workspace_id delivered this).
      await expect(adamRow.getByTitle('Make a normal member')).toBeVisible();
    });

    await test.step('a board create and delete in A', async () => {
      await openWorkspace(olivia, 'Seed Alpha');
      await createBoard(olivia, boardName);
      await retireBoardCard(olivia, boardName);
    });

    // Let any (wrong) propagation land inside the window before judging.
    await page.waitForTimeout(2_500);
    const delivered = envelopes() - baseline;
    expect(delivered, 'envelopes delivered during workspace A noise').toBe(0);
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

// Journey 1b: the snapshot count. See the header comment — the same
// noise writes as journey 1, judged on snapshots instead of refetches.
test('a team change in workspace A causes 0 snapshots for a workspace B viewer', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const boardName = `E2E snap ${run}`;

  // The viewer: Bea, exactly journey 1's context (Mia belongs to both
  // workspaces, so her bindings legitimately span A; Bea's do not).
  const viewerCtx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    serviceWorkers: 'block',
  });
  const page = await viewerCtx.newPage();
  const envelopes = watchEnvelopes(page);
  await choseWorkspace(page, WORKSPACE_BETA);
  await signInWithMagicLink(page, BEA.email);
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: 'Beta board' })).toBeVisible();
  // The J6 settle: the baseline below must start on a quiet page.
  await page.waitForTimeout(3_500);
  const baseline = envelopes();

  // The collector starts BEFORE the pin — it must see it, so the drain
  // below can flush exactly the pinned fetch.
  const snapshots = collectSnapshots(page);

  // Pin the viewer's drift poll: one fetch observed, the next ~20s out —
  // the actor setup (~3s) and the writes + settle (~12s) below both land
  // inside that gap. The actor is ONE page navigated between the two
  // write surfaces, exactly journey 1's flow: a context with two tabs
  // has a hidden one, and a hidden tab's clicks hang (the stability
  // check waits for animation frames a hidden page never paints). The
  // actor pages are created after the pin and written to immediately.
  await page
    .waitForRequest((request) => request.url().includes('getBoardsSnapshot'), {
      timeout: 30_000,
    })
    .catch(() => {});

  const actorCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const olivia = await actorCtx.newPage();
  await gotoHydrated(olivia, `/w/${WORKSPACE_ALPHA}/t/${TEAMS.platform}`);

  snapshots(); // drain the pinned fetch

  let failed = false;
  try {
    await test.step('the team_members write in A', async () => {
      const adamRow = olivia.locator('li').filter({ hasText: 'Adam Admin' });
      await expect(adamRow).toBeVisible();
      await adamRow.getByTitle('Make a team admin').click();
      // The demote button appearing is the write's arrival on the
      // ACTOR's side — the noise itself, not something the viewer sees.
      await expect(adamRow.getByTitle('Make a normal member')).toBeVisible();
    });

    await test.step('the board create and delete in A', async () => {
      await openWorkspace(olivia, 'Seed Alpha');
      await createBoard(olivia, boardName);
      await retireBoardCard(olivia, boardName);
    });

    // Let any (wrong) propagation land inside the window before judging.
    await page.waitForTimeout(2_500);
    const fetched = snapshots();
    expect(
      fetched,
      `workspace B viewer fetched snapshots during workspace A noise: ${fetched.join(' | ')}`,
    ).toEqual([]);
    // The wire corroborates: nothing about A reached B's socket at all.
    const delivered = envelopes() - baseline;
    expect(delivered, 'envelopes delivered during workspace A noise').toBe(0);
    // Her own workspace stayed live and correct throughout.
    await expect(page.getByRole('link', { name: 'Beta board' })).toBeVisible();
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    await actorCtx.close().catch(() => {});
    await viewerCtx.close().catch(() => {});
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

  // The viewer: Adam on his workspace A dashboard. The envelope probe is
  // attached before the app loads.
  const envelopes = watchEnvelopes(page);
  await choseWorkspace(page, WORKSPACE_ALPHA);
  await gotoHydrated(page, '/');
  await expect(page.getByRole('link', { name: 'Roadmap' })).toBeVisible();
  await page.waitForTimeout(3_500);
  const baseline = envelopes();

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
      // Let any late envelope land inside the window before judging. A
      // board row rides as an id-only notice (ADR-0030 D2): one envelope,
      // then the transport's ONE targeted RLS-scoped read of that row —
      // the delivery itself, never a snapshot refetch.
      await page.waitForTimeout(1_500);
      expect(envelopes('board') - baseline, 'the create arrived as exactly one envelope').toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual(['/rest/v1/boards']);
    });

    await test.step('the delete arrives too (replica identity full)', async () => {
      const baseAfterCreate = envelopes('board');
      const fetched = collectRefetches(page);
      await retireBoardCard(olivia, boardName);
      await expect(page.getByRole('link', { name: boardName })).toHaveCount(0);
      await page.waitForTimeout(1_500);
      // The retire must reach the workspace topic as its own envelope —
      // the relay would still drop the row locally, so the ENVELOPE is
      // the delivery's own proof (#268: retire is an UPDATE, the same
      // id-only notice and targeted read as the create).
      expect(
        envelopes('board') - baseAfterCreate,
        'the retire arrived as exactly one envelope',
      ).toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual(['/rest/v1/boards']);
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

// The removal clicks below carry explicit 10 s timeouts so a hung click
// fails as an ordinary locator timeout, never as the test deadline (a
// deadline timeout would read as an unrelated failure, not this
// journey's own assertion).
test('a teammate’s untag and unassign land live on the open board', async ({ page, browser }) => {
  test.setTimeout(150_000);

  // The viewer: Adam on the open Roadmap board — no drawer, so the only
  // engine polls are the board engine's and the ws-detail engine's
  // (both excluded above as drift). The envelope probe is attached
  // before the app loads.
  const envelopes = watchEnvelopes(page);
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(card(page, 'Seed card 5')).toBeVisible();
  // The face starts clean: the seed's tag/assignee formulas skip card 5
  // (5 % 4 ≠ 0, 5 % 7 ≠ 0) — the arrivals below can only be the folds.
  await expect(card(page, 'Seed card 5').getByText('#bug', { exact: true })).toHaveCount(0);
  await expect(card(page, 'Seed card 5').getByTitle(/^Assigned to /)).toHaveCount(0);
  // Let the opened topics settle so each step's count starts quiet (the
  // J6 settle).
  await page.waitForTimeout(3_500);

  // The actor: Olivia (owner) assigns Mia and tags #bug on the same
  // card from her own context, then removes both. The removals are the
  // journey's point: each is a single join-row DELETE — the only wake
  // the topic can get for it (updateCard logs no events row for an
  // assignee or tag change) — so the join row's own envelope is the
  // binding's proof.
  const actorCtx = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const olivia = await actorCtx.newPage();
  let failed = false;
  try {
    await gotoHydrated(olivia, `/b/${BOARDS.roadmap}`);
    await card(olivia, 'Seed card 5').click();
    const actorDrawer = olivia.getByRole('complementary');
    await actorDrawer.getByRole('button', { name: '⚙ Settings' }).click();

    await test.step('the assign lands live (card_assignees, board_id filter)', async () => {
      const fetched = collectRefetches(page);
      const before = envelopes('card_assignee');
      await actorDrawer.getByRole('button', { name: '+ Assign' }).click();
      await actorDrawer.getByRole('button', { name: /Mia Member/ }).click();
      await expect(actorDrawer.getByTitle('Unassign Mia Member')).toBeVisible();
      // The avatar's title carries the member's name — the fold applied
      // on the viewer's side, in place, no navigation.
      await expect(card(page, 'Seed card 5').getByTitle('Assigned to Mia Member')).toBeVisible();
      await page.waitForTimeout(1_500);
      expect(
        envelopes('card_assignee') - before,
        'the assign arrived as exactly one card_assignee envelope',
      ).toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
    });

    await test.step('the tag lands live (card_tags, board_id filter)', async () => {
      const fetched = collectRefetches(page);
      const before = envelopes('card_tag');
      // Close the assign picker first — its dropdown overlays the rows
      // below it while open.
      await actorDrawer.getByRole('button', { name: '+ Assign' }).click();
      const tagInput = actorDrawer.getByPlaceholder('+ tag…');
      await tagInput.fill('bug');
      await tagInput.press('Enter');
      await expect(actorDrawer.getByTitle('Remove #bug')).toBeVisible();
      await expect(card(page, 'Seed card 5').getByText('#bug', { exact: true })).toBeVisible();
      await page.waitForTimeout(1_500);
      expect(
        envelopes('card_tag') - before,
        'the tag arrived as exactly one card_tag envelope',
      ).toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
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
      const before = envelopes('card_assignee');
      // Bounded (see the KNOWN EXPECTED FAILURE note): the untag step's
      // fold push can revert the chips on the actor's own drawer too, and
      // a hung click must fail as an ordinary locator timeout, never the
      // test deadline.
      await actorDrawer.getByTitle('Unassign Mia Member').click({ timeout: 10_000 });
      await expect(actorDrawer.getByTitle('Unassign Mia Member')).toHaveCount(0);
      await expect(card(page, 'Seed card 5').getByTitle('Assigned to Mia Member')).toHaveCount(0);
      await page.waitForTimeout(1_500);
      expect(
        envelopes('card_assignee') - before,
        'the unassign arrived as exactly one card_assignee envelope',
      ).toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
    });

    await test.step('the untag lands live (a DELETE through replica identity full)', async () => {
      const fetched = collectRefetches(page, true);
      const before = envelopes('card_tag');
      await actorDrawer.getByTitle('Remove #bug').click({ timeout: 10_000 });
      await expect(actorDrawer.getByTitle('Remove #bug')).toHaveCount(0);
      await expect(card(page, 'Seed card 5').getByText('#bug', { exact: true })).toHaveCount(0);
      await page.waitForTimeout(1_500);
      expect(
        envelopes('card_tag') - before,
        'the untag arrived as exactly one card_tag envelope',
      ).toBe(1);
      const refetches = fetched();
      expect(refetches, `viewer refetched: ${refetches.join(' | ')}`).toEqual([]);
    });

    // No navigation at any point — every arrival was a fold.
    expect(page.url()).toContain(`/b/${BOARDS.roadmap}`);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    await actorCtx.close().catch(() => {});
    // The journey's own removals restore the card on success; the
    // restore's fresh load is the durable gone-check either way.
    if (failed) await restoreSeed(browser, { card: true }).catch(() => {});
    else await restoreSeed(browser, { card: true });
  }
});
