// J10 — the perf journey (card #125): dashboard → board → card → chat →
// back, plus a warm board revisit. Unlike J1–J6 this is a MEASUREMENT:
// it writes no data, reads the app's own perf marks through the
// ?perf=1 hook (window.__orbPerf, lib/perf.ts), harvests every
// server-function Server-Timing header (src/server/server-timing.ts)
// and emits one JSON artifact (attached to the report + written under
// test-results/) — the local run's numbers are the "local stack"
// column of docs/architecture/target.md; the nightly workflow's run
// against preview (docs/runbooks/ci-cd.md) is the preview column.
//
// It runs in its own project (playwright.config.ts, chromium-perf):
// timings want a quiet fabric, and it does not belong to the functional
// gate. Locally: `pnpm exec playwright test --project=chromium-perf`.
//
// Wall-clock step times are orientation; the BUDGETS are the marks
// (docs/architecture/performance.md): warm open ≤ 100 ms, cold panel
// open ≤ 1.5 s p95. The journey asserts the instrumentation (marks and
// headers recorded, warm/cold split correct) — never a wall-clock bound,
// which would flake on CI noise. The dashboard's open is marked too
// (dashboard-open — Part A gives every open path a mark), so the
// journey pins its warm/cold pair as well.
import { writeFileSync } from 'node:fs';

import { expect, test, type Page } from './support/test';
import { holdFor } from './support/quiet';

import { gotoHydrated, liveBoard } from './support/board';
import { passCloudflareAccess } from './support/perf-auth';

test.use({ storageState: 'e2e/.auth/perf.json' });
test.setTimeout(120_000);

// The budget table (docs/architecture/performance.md), embedded so the
// artifact carries its own reference — the dashboard and target.md
// compare against these, not against a previous run.
const BUDGETS = {
  warm_open_ms: 100,
  warm_interactive_ms: 200,
  cold_open_ms: 1500,
  echo_ms: 500,
  revalidate_ms: 300,
  notif_card_open_ms: 200,
} as const;

// The journey writes no data, so the signed-in account has to bring it.
const NEEDS_DATA =
  'the perf account needs a workspace with a board that has at least one card (docs/runbooks/ci-cd.md)';

const NEEDS_NOTIF =
  'the perf account needs one notification mentioning it on a card of the card-bearing board — re-seed per docs/runbooks/ci-cd.md';

type JourneyMark = { label: string; duration: number; warm?: boolean };
type ServerTimingEntry = {
  fn: string;
  auth_ms: number;
  db_ms: number;
  total_ms: number;
  round_trips: number;
};

/** One /_server response's our-header parse: auth/db/total + trips.
 *  Null when the header carries only the frame's own solid-* metrics. */
function parseOurTiming(header: string): Omit<ServerTimingEntry, 'fn'> | null {
  if (!header.includes('auth;dur=')) return null;
  const metric = (name: string) => Number(header.match(new RegExp(`${name};dur=([\\d.]+)`))?.[1]);
  const trips = Number(header.match(/supabase;desc="round-trips=(\d+)"/)?.[1]);
  return {
    auth_ms: metric('auth') || 0,
    db_ms: metric('db') || 0,
    total_ms: metric('total') || 0,
    round_trips: Number.isFinite(trips) ? trips : 0,
  };
}

/** The server function's export name from the /_server URL — the id
 *  segment is the URL-encoded `module#export` (the module path is build
 *  detail; the export is the stable identity the artifact groups by). */
function fnNameOf(url: URL): string {
  const id = decodeURIComponent(
    url.pathname.replace(/^\/_server\/(?:data\/|live\/)?/, '').split('?')[0]!,
  );
  return id.includes('#') ? (id.split('#')[1] as string) : id;
}

/** Harvest our Server-Timing header from every server-function call. */
function collectServerTiming(page: Page, into: ServerTimingEntry[]): void {
  page.on('response', (res) => {
    const url = new URL(res.url());
    if (!url.pathname.startsWith('/_server/')) return;
    // headers() joins repeated headers with ", " — the frame's own
    // solid-* entries and ours both ride; parseOurTiming picks ours out.
    const header = res.headers()['server-timing'];
    if (header === undefined) return;
    const ours = parseOurTiming(header);
    if (!ours) return;
    into.push({ fn: fnNameOf(url), ...ours });
  });
}

/** The worker's Smart Placement verdict (ADR-0027): `cf-placement: remote-*`
 *  = routed by placement (running near Supabase), `local-*` = ran near the
 *  request. First worker-served response that carries it wins — it is a
 *  property of the worker, not the request. Null when no response carried
 *  it (static assets only, or the header absent). Carried in the artifact's
 *  meta so every nightly answers "is placement active?" — the per-trip
 *  ~300 ms the revalidate budget busts on (#314) is exactly what placement
 *  exists to collapse, and the nightly's runner is the only multi-location
 *  traffic preview ever gets. */
function collectPlacement(page: Page): () => string | null {
  let placement: string | null = null;
  page.on('response', (res) => {
    if (placement !== null) return;
    const header = res.headers()['cf-placement'];
    if (header !== undefined) placement = header;
  });
  return () => placement;
}

/** The journey's read of the app's own marks (recent = in record order). */
async function readMarks(page: Page): Promise<JourneyMark[]> {
  return page.evaluate(
    () => (window as { __orbPerf?: () => { recent: JourneyMark[] } }).__orbPerf?.().recent ?? [],
  );
}

/** The most recent sample of a label (labels open at most twice here). */
async function lastMark(page: Page, label: string): Promise<JourneyMark | undefined> {
  const all = (await readMarks(page)).filter((m) => m.label === label);
  return all.at(-1);
}

test('perf journey: dashboard → board → card → chat → back', async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin;
  await passCloudflareAccess(page.context(), appOrigin);
  const serverTiming: ServerTimingEntry[] = [];
  collectServerTiming(page, serverTiming);
  const placementOf = collectPlacement(page);
  // Credential hygiene: the service-token headers belong to the app's
  // origin only (perf-auth.ts). This audit fails the run if a request to
  // any other origin (Supabase, third parties) ever carries them.
  const credentialed: string[] = [];
  page.on('request', (req) => {
    const headers = req.headers();
    const origin = new URL(req.url()).origin;
    if (
      origin !== appOrigin &&
      (headers['cf-access-client-id'] || headers['cf-access-client-secret'])
    ) {
      credentialed.push(origin);
    }
  });
  const steps: Record<string, number> = {};
  const timed = async (name: string, step: () => Promise<void>) => {
    const startedAt = Date.now();
    await step();
    steps[name] = Date.now() - startedAt;
  };

  // First load carries ?perf=1: it turns on the debug panel and its
  // hook (lib/perf.ts); localStorage persists the flag for the context.
  // Polled, not instant: the hook installs with the client render, which
  // can land a beat after hydration flags done on a warm server.
  await timed('boot-and-flag', () => gotoHydrated(page, '/legal/terms?perf=1'));
  await expect
    .poll(() =>
      page.evaluate(() => typeof (window as { __orbPerf?: unknown }).__orbPerf === 'function'),
    )
    .toBe(true);

  // #259's predownload (idle after ANY signed-in load) saves the boards
  // list — and the 20 recently-updated boards — into the cache before
  // step 1 can open the dashboard, so a fresh context no longer means
  // an empty one. Clear the cache — through a second connection
  // (deleteDatabase would block behind the app's open one): the cold
  // assertions below measure a genuinely cold open, the measurement's
  // premise restored (stronger, not weaker — the predownload is
  // one-shot per page load, so nothing re-fills after the clear).
  //
  // The wait before the clear is the predownload's OWN completion
  // signal, not a sleep: a fresh context has no throttle marker
  // (offline-predownload.ts MARKER_KEY), so the run ALWAYS executes
  // here — ~25 sequential fetches against preview that the old fixed
  // wait raced (a board:<id> save landing after the clear re-warmed
  // the measured open — the cold assertion's second fake-warm source,
  // #309's card). runPredownload's markRan writes only at the END of a
  // completed run, so a readable marker means every write has landed.
  // The cache is USER-SCOPED (cache.ts scoped(): `<uid>:<key>`), so the
  // marker is matched by its `:predownload:last-run` suffix — the same
  // shape the sibling offline specs use (offline-predownload.spec.ts).
  // No fallback clear: a run the gate stopped cannot fire on CI (online,
  // visible headless tab), so an unreadable marker after the bound
  // means the run is merely SLOW — and clearing mid-run re-warms the
  // measured open, the exact fake this waits out. That is a nightly
  // anomaly worth a red run: fail naming it, never measure through it.
  // Errors degrade to "proceed" (a missing/mis-shaped DB has no
  // predownload mid-write to race), matching the db-open fallback.
  const markerReadable = () =>
    page.evaluate(async () => {
      try {
        // Version 1 and the 'entries' store mirror cache.ts's DB_NAME/
        // VERSION/STORE — bump cache.ts's VERSION and this probe (and
        // the clear below) degrade or no-op confusingly, so tie them.
        const db = await new Promise<IDBDatabase | null>((resolve) => {
          const request = indexedDB.open('orbit-cache', 1);
          request.onupgradeneeded = () => {
            for (const name of Array.from(request.result.objectStoreNames)) {
              request.result.deleteObjectStore(name);
            }
            request.result.createObjectStore('entries');
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => resolve(null);
        });
        if (!db) return true;
        const read = <T>(work: (store: IDBObjectStore) => IDBRequest): Promise<T | null> =>
          new Promise((resolve) => {
            const tx = db.transaction('entries', 'readonly');
            const request = work(tx.objectStore('entries'));
            tx.oncomplete = () => resolve((request.result as T) ?? null);
            tx.onerror = tx.onabort = () => resolve(null);
          });
        const keys = await read<IDBValidKey[]>((store) => store.getAllKeys());
        const match = keys?.find((k) => String(k).endsWith(':predownload:last-run'));
        if (!match) {
          db.close();
          return false;
        }
        const entry = await read<{ value?: { at: number } }>((store) => store.get(match));
        db.close();
        return entry?.value?.at !== undefined;
      } catch {
        return true; // no readable cache — nothing raced the clear
      }
    });
  let readable = await markerReadable();
  for (let waited = 0; !readable && waited < 30_000; waited += 1_000) {
    await holdFor(page, 1_000);
    readable = await markerReadable();
  }
  if (!readable) {
    throw new Error(
      'perf journey: the predownload never completed — no :predownload:last-run ' +
        'marker after 30s. Clearing mid-run would re-warm the measured open, so ' +
        'this run fails instead of measuring a fake cold open (#309).',
    );
  }
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('orbit-cache', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null as unknown as IDBDatabase);
    });
    if (!db) return;
    for (const store of Array.from(db.objectStoreNames)) {
      await new Promise((resolve) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = resolve;
      });
    }
    db.close();
  });

  // 1. Dashboard — enter home via the header logo (the #154 full-load
  //    hydration workaround, support/board.ts openHome), then open the
  //    first workspace when none is current yet (the same shape
  //    openWorkspace uses in J3, target-agnostic: whatever workspace the
  //    perf account owns — Seed Alpha locally, its own on preview).
  await timed('dashboard', async () => {
    await page.getByRole('navigation').getByRole('link', { name: /Orbit/ }).click();
    const pick = page.getByRole('button', { name: /Open →$/ }).first();
    const boardsSearch = page.getByPlaceholder('Search boards…');
    const createWorkspace = page.getByRole('heading', { name: 'Create your workspace' });
    await expect(pick.or(boardsSearch).or(createWorkspace).first()).toBeVisible();
    // The workspace picker offers creation too, so the pick wins; the
    // creation card alone means the account is in no workspace.
    if (await pick.isVisible()) await pick.click();
    else if (await createWorkspace.isVisible()) {
      throw new Error(`perf journey: no workspace — ${NEEDS_DATA}`);
    }
    await expect(boardsSearch).toBeVisible();
  });

  // The dashboard's own open mark (dashboard-open, Part A's review): a
  // fresh context starts with an empty cache, so this first boards open
  // is COLD — the wire, not a seed. Polled, not instant: the view shell
  // can paint before the first stream value ends the mark.
  await expect.poll(async () => (await lastMark(page, 'dashboard-open')) !== undefined).toBe(true);
  const dashboardCold = await lastMark(page, 'dashboard-open');
  expect(dashboardCold!.warm, 'the first dashboard open is cold (empty cache)').toBe(false);

  // 2. Board, COLD — the first board in the list that HAS cards. The
  //    list shows only name/description (no card count), so probe: open
  //    each link until one paints a card — leftover empty boards exist
  //    on a shared local stack (other journeys' "E2E live" rows), and
  //    the nightly's perf account must own at least one card-bearing
  //    board for the card/chat legs. Every board has its own cache key,
  //    so the chosen board's first open is still a genuinely COLD one
  //    (the probe boards' board-open marks stay in the buffer too —
  //    honest data, the artifact carries them).
  //
  //    The pointer never touches a tile (#139's tile-hover prefetch):
  //    BoardCard warms the board snapshot onMouseEnter (PR #309), and
  //    Playwright's .click() hovers first — a warm cache entry here
  //    would fake the measured open. The probe clicks are synthetic
  //    (dispatchEvent): the router intercepts the bubbled anchor click
  //    exactly as it does a real one, but the pointer never moves. The
  //    pointer also parks off the grid before the first probe — step 1
  //    left it over the workspace picker's Open button, and Chromium
  //    re-evaluates hover after layout changes, so the resting cursor
  //    could land on a tile of the freshly rendered grid.
  let boardUrl = '';
  await timed('board-cold', async () => {
    await page.mouse.move(0, 0);
    const links = page.locator('a[href^="/b/"]');
    const total = await links.count();
    if (total === 0) throw new Error(`perf journey: no boards — ${NEEDS_DATA}`);
    for (let i = 0; i < total; i++) {
      await links.nth(i).dispatchEvent('click');
      try {
        await expect(page.locator('article[data-card]').first()).toBeVisible({
          timeout: 5_000,
        });
        boardUrl = new URL(page.url()).pathname;
        return;
      } catch {
        if (i === total - 1) {
          throw new Error(`perf journey: no board has cards — ${NEEDS_DATA}`);
        }
        // Same-origin <a> clicks are client-side router navigations
        // (the router intercepts anchors — no explicitLinks), so goBack
        // pops history back to the grid and the next link is a fresh
        // route mount with its own cache key.
        await page.goBack();
        await expect(links.nth(i + 1)).toBeVisible();
      }
    }
  });
  const coldBoard = await lastMark(page, 'board-open');
  expect(coldBoard, 'board-open recorded on the cold open').toBeDefined();
  expect(coldBoard!.warm).toBe(false);

  // 3. Card drawer — the drawer's own open stream is the comments
  //    thread (the default chat tab); the timeline is the settings
  //    tab's stream and stays out of this journey.
  await timed('card-drawer', async () => {
    await page.locator('article[data-card]').first().click();
    await expect(page.getByRole('complementary')).toBeVisible();
  });
  await expect
    .poll(async () => (await lastMark(page, 'card-comments-open')) !== undefined)
    .toBe(true);

  // 4. Board chat — the drawer's overlay intercepts board-header clicks,
  //    so close it first (its × button), then open the chat panel.
  await timed('board-chat', async () => {
    const drawer = page.getByRole('complementary');
    if (await drawer.isVisible()) await drawer.getByRole('button', { name: '×' }).click();
    await expect(drawer).toBeHidden();
    await liveBoard(page).getByTitle('Board chat').click();
    await expect(
      page.locator('[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]'),
    ).toBeVisible();
  });
  await expect.poll(async () => (await lastMark(page, 'board-chat-open')) !== undefined).toBe(true);

  // 5. Back — close the chat panel (its own × Close button — the panel's
  //    backdrop covers the header's chat toggle) and return to the
  //    dashboard.
  await timed('back-to-dashboard', async () => {
    await page.getByRole('complementary').getByTitle('Close').click();
    await page.getByRole('navigation').getByRole('link', { name: /Orbit/ }).click();
    await expect(page.getByPlaceholder('Search boards…')).toBeVisible();
  });
  // The return's dashboard-open is the WARM half of the pair: the boards
  // cache was seeded by step 1's cold open, so this open paints from the
  // seed (the ≤ 100 ms budget — the same contract the warm board reopen
  // below shows). Polled: the mark lands with the first cached seed,
  // which the boards-search render can outrun by a beat.
  await expect.poll(async () => (await lastMark(page, 'dashboard-open'))?.warm).toBe(true);
  // One buffer holds everything since the boot load (the router
  // intercepts same-origin anchors, so only step 6's goto is a full
  // load) — capture it now so the artifact carries the whole journey.
  const marksBeforeReload = await readMarks(page);
  expect(
    marksBeforeReload.find((m) => m.label === 'dashboard-open')!.warm,
    'the first dashboard open (step 1) was cold',
  ).toBe(false);

  // 6. Board, WARM — a full page load of the same board: the cached
  //    seed paints first and ends board-open (warm: true) — the
  //    ≤ 100 ms budget, the whole point of the cache. A full load
  //    starts a fresh marks buffer (the panel's history is per load),
  //    so the warm sample is the only one in the buffer — the cold
  //    one was captured above, before the reload.
  await timed('board-warm', async () => {
    await gotoHydrated(page, boardUrl);
    await expect(page.locator('article[data-card]').first()).toBeVisible();
  });
  const warmBoard = await lastMark(page, 'board-open');
  expect(warmBoard, 'board-open recorded on the warm revisit').toBeDefined();
  expect(warmBoard!.warm).toBe(true);
  expect(coldBoard!.warm).toBe(false); // the pair, captured across the reload

  // 7. Notification → card open (card #139): the budgeted composed
  //    journey, click → card drawer open. The perf account's seeded
  //    mention (supabase/seed.sql locally; on preview the account needs
  //    one notification naming a card on the card-bearing board) sits
  //    in the bell — read or unread, "Show read" lists it, and past
  //    #225's first page the "Load older notifications" affordance
  //    reaches it (the live inbox is the newest 50 rows; a nightly
  //    account's inbox grows, the seed is old). The click arms
  //    notif-card-open (NotificationFeed / NotificationBell); the
  //    board route opening THAT card's drawer settles it. Warmth: the
  //    arrival's prefetch (warmNotificationTarget → warm-if-missing,
  //    lib/prefetch.ts) is what should make a first-contact open land
  //    under the 200 ms bound; after this journey's earlier steps the
  //    board cache is warm anyway, so the bound judged here is the
  //    composed journey itself.
  await timed('notification-card', async () => {
    await page.getByRole('button', { name: /^Notifications/ }).click();
    // The row's accessible name is its human line (notification-text),
    // not the row's body — "Mia Member mentioned you on #1 · Seed card
    // 1 · Roadmap".
    const row = page.getByRole('button', { name: /mentioned you/ }).first();
    if (!(await row.isVisible())) {
      await page.getByRole('button', { name: 'Show read' }).click();
    }
    // Narrow the pool first: the bell renders only the first 40 pool
    // rows (shown()'s slice), so an inbox with 40+ non-chat rows newer
    // than the seed hides it even with every page loaded — the search
    // box filters the whole loaded pool BEFORE the slice, and 'mention'
    // matches the row's kind (NotificationRow.kind) whatever the target.
    const search = page.getByPlaceholder('Search notifications…');
    if (await search.isVisible()) await search.fill('mention');
    // Older pages (#225): the bell's live pool carries the newest 50;
    // walk the affordance (bounded — five pages) before declaring the
    // seed missing. Each click appends one 50-row page to the pool; the
    // button is a Loading… span while a page is in flight, so the wait
    // between walks is "the row shows or the button is back" — a slow
    // page is never under-counted (the walk would otherwise break early
    // and report a missing seed that was still arriving).
    const loadOlder = page.getByRole('button', { name: /Load older notifications/ });
    let walked = 0;
    for (let older = 0; older < 5 && !(await row.isVisible()); older += 1) {
      if (!(await loadOlder.isVisible())) {
        // No affordance: either the pool ran out (it hides then) or a
        // page is mid-load — wait out the load, then re-check once.
        await holdFor(page, 1_000);
        if (!(await loadOlder.isVisible())) break;
      }
      walked += 1;
      await loadOlder.click();
      for (
        let waited = 0;
        waited < 10_000 && !(await row.isVisible()) && !(await loadOlder.isVisible());
        waited += 250
      ) {
        await holdFor(page, 250);
      }
    }
    // Fail fast WITH the bell's state in the message: the next red run
    // must say whether the seed is missing or merely paged out — the
    // playwright-report can never be uploaded (it would carry the
    // Access session cookie; the artifact contract stays JSON-only).
    // Row text is truncated per line: the log is public.
    if (!(await row.isVisible())) {
      const seen = await page
        // The toggle's active label is 'Unread only' — 'Show read' is
        // the inactive one (NotificationBell's setShowRead button), so
        // both spellings must match or the flag prints backwards.
        .getByRole('button', { name: /^(Show read|Unread only)$/ })
        .isVisible()
        .catch(() => false);
      const bellRows = await page
        .locator('aside button')
        .allTextContents()
        .catch(() => []);
      throw new Error(
        `perf journey: no mention notification after Show read(${seen}), ` +
          `search('mention') and ${walked} older-page walk(s) — bell rows: ` +
          `${JSON.stringify(bellRows.slice(0, 12).map((t) => t.slice(0, 80)))}` +
          ` — ${NEEDS_NOTIF}`,
      );
    }
    await row.click();
    await expect(page.getByRole('complementary')).toBeVisible();
  });
  await expect.poll(async () => (await lastMark(page, 'notif-card-open')) !== undefined).toBe(true);

  // The Server-Timing contract held on every server-function call the
  // journey made: each carries our header, and it parses. (A zero is a
  // legal value — durations round to 0.1 ms and a trivial call can land
  // at 0.0; the length check above is the "header present" half.)
  expect(serverTiming.length, 'server-function calls carried Server-Timing').toBeGreaterThan(0);
  for (const entry of serverTiming) {
    expect(entry.round_trips).toBeGreaterThanOrEqual(0);
    expect(entry.total_ms).toBeGreaterThanOrEqual(0);
  }
  // No request to another origin carried the Access headers.
  expect(credentialed, 'no other origin receives the CF Access service-token headers').toEqual([]);

  // The artifact: steps (wall), marks (the budgeted signal, warm/cold
  // attributed, across every page load), Server-Timing per server
  // function, and the budgets the numbers are judged against.
  const artifact = {
    meta: {
      base: new URL(page.url()).origin,
      at: new Date().toISOString(),
      ua: page.context().browser()?.browserType().name() ?? 'chromium',
      placement: placementOf(),
    },
    budgets: BUDGETS,
    steps,
    marks: [...marksBeforeReload, ...(await readMarks(page))],
    server_timing: serverTiming,
  };
  const body = JSON.stringify(artifact, null, 2);
  await test.info().attach('perf-journey', { body, contentType: 'application/json' });
  writeFileSync(test.info().outputPath('perf-journey.json'), body);

  // Compact lines for the run log (the workflow's summary reads them).
  console.log('\nperf journey (ms):');
  console.log('  steps:', JSON.stringify(steps));
  console.log('  marks:', marksLine(artifact.marks));
  console.log('  placement:', artifact.meta.placement ?? '(no cf-placement header)');
  console.log(
    '  server:',
    artifact.server_timing
      .map((s) => `${s.fn} total=${s.total_ms} trips=${s.round_trips}`)
      .join(', '),
  );
});

function marksLine(marks: JourneyMark[]): string {
  return marks
    .map(
      (m) =>
        `${m.label}${m.warm === undefined ? '' : m.warm ? '(warm)' : '(cold)'}=${Math.round(m.duration)}`,
    )
    .join(' ');
}
