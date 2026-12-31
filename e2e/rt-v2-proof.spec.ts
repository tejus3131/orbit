// Card #294's proof journeys (RT14): the RFC § Performance budget rows
// the spike never proved — revocation (row 5), reconnect catch-up
// (row 7) and the forged-envelope refusal — run on the local stack with
// the flag-on forcing mock (the #289 project: rt_v2_board on for Mia).
//
// The wire verdicts ride REAL supabase-js clients in the test process
// (e2e/support/rt-raw.ts): token before subscribe, version before join,
// NO app code — no fold, no poll, no rejoin. Such a channel is by
// construction "a client that ignores rotate" (RFC § Topic versions),
// and the assertions (0 events after a revocation commit, a refused
// join, a refused send) hold against the wire, not a surface.
//
// The revocation is the real UX path: the board settings panel's
// per-member access (the j5 gesture) on the PRIVATE board — quiet by
// seed (only j5 touches it, on the flag-off v1 wire a version bump
// cannot disturb it), so a parallel journey's observer never rides the
// rotated topic. The grant is guarded before the journey and restored
// through the stack's own SQL (the j5 restore pattern) — a mid-journey
// failure must never leave the seed revoked, which would refuse every
// later journey's member join.
import { expect, test, type Browser, type Page } from './support/test';
import { holdFor } from './support/quiet';

import { gotoHydrated, liveBoard } from './support/board';
import {
  closeViewer,
  deleteBurstMessages,
  joinBoardTopic,
  readBoardTopicVersion,
  writeCardTitle,
} from './support/rt-raw';
import { authFile, BOARDS } from './support/seed';
import { stackSql } from './support/stack';
import { sayYes } from './support/confirm';

// The default page is the ROW-7 OBSERVER: a v2-wired member seat. The
// rt v2 forcing mock admits MIA only (the flag's test targeting), so the
// observer must be Mia — as the owner seat the page ran the v1 wire,
// never joined the v2 board topic, and the catch-up was unreachable by
// construction (the round-1..3 CI failures, root-caused from the
// instrumented trace). Rows 5 and the forged-envelope journey build
// their own contexts and are unaffected.
test.use({ storageState: authFile('member') });
test.use({ viewport: { width: 1440, height: 900 } });

/** A page in its own context (its own socket, its own flags evaluation). */
async function pageAs(browser: Browser, state: string): Promise<Page> {
  const context = await browser.newContext({
    storageState: state,
    serviceWorkers: 'block',
  });
  return context.newPage();
}

const PRIVATE = BOARDS.private;
const PRIVATE_CARD_1 = '5eed0000-0000-4000-8005-000000003001'; // "Seed card 1"
const ROADMAP_CARD_1 = '5eed0000-0000-4000-8005-000000001001'; // "Seed card 1"
const privatePath = `/b/${PRIVATE}`;

/** Mia's seed grant on the Private board — guaranteed before the row-5
 *  journey runs and restored after it (a revoked grant would refuse the
 *  member seat's join and poison every later journey). */
function guardMiaGrant(): void {
  stackSql(
    `insert into public.board_access (board_id, team_id, access)
     select id, public.person_of(workspace_id, '5eed0000-0000-4000-8000-000000000003'), 'edit'
       from public.boards where id = '${PRIVATE}'
     on conflict (board_id, team_id) do update set access = 'edit'`,
  );
}

test('row 5 — removing a member: 0 events to the removed client (rotate ignored), remaining members receive again', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const run = `rtproof-${Date.now() % 100000}`;
  const ownerState = authFile('owner');
  const memberState = authFile('member');
  guardMiaGrant();

  // ── the wire: both seats joined on the private board's live topic ──
  const removed = await joinBoardTopic(memberState, PRIVATE); // Mia — about to lose access
  await removed.joined;
  const remaining = await joinBoardTopic(ownerState, PRIVATE); // Olivia — stays
  await remaining.joined;
  const versionBefore = (await readBoardTopicVersion(memberState, PRIVATE)) ?? 1;

  try {
    // Sanity: the wire carries a write to BOTH joined clients (every
    // writer fires the triggers — direct writes included, the RFC's own
    // parity rule). The title is restored below.
    await writeCardTitle(ownerState, PRIVATE_CARD_1, `RT-proof sanity ${run}`);
    await expect.poll(() => removed.events.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
    await expect.poll(() => remaining.events.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
    await writeCardTitle(ownerState, PRIVATE_CARD_1, 'Seed card 1');

    // ── the revocation: the settings panel's real gesture ───────────────
    const olivia = await pageAs(browser, ownerState);
    await gotoHydrated(olivia, privatePath);
    await liveBoard(olivia).getByTitle('Board settings — name, description, member access').click();
    const miaRow = olivia.locator('li').filter({ hasText: 'Mia Member' });
    await expect(miaRow).toBeVisible();
    await miaRow.getByRole('button', { name: 'None', exact: true }).click();
    await sayYes(olivia, 'Remove access');
    await expect(miaRow.getByRole('button', { name: 'None', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // The commit landed: the removed member's version read stops
    // returning rows (RLS hides the scope — the gate's own signal). The
    // class assertion above can be the optimistic write, so this is the
    // durable proof (the j5 rule).
    await expect
      .poll(async () => readBoardTopicVersion(memberState, PRIVATE), {
        timeout: 10_000,
        message: 'the removed member reads no version row after the commit',
      })
      .toBeNull();

    // ── 0 events, including a client that ignores rotate ────────────────
    // Mia's channel stays joined on the OLD topic name and never rejoins;
    // the receive gate denies every delivery past the bump.
    const removedBefore = removed.events.length;
    await writeCardTitle(ownerState, PRIVATE_CARD_1, `RT-proof after ${run} a`);
    await holdFor(olivia, 2_000);
    await writeCardTitle(ownerState, PRIVATE_CARD_1, `RT-proof after ${run} b`);
    await holdFor(olivia, 6_000);
    expect(
      removed.events.length,
      `the removed client received ${removed.events.length - removedBefore} event(s) after the commit`,
    ).toBe(removedBefore);

    // A fresh join on the OLD name is refused (the version is stale), and
    // a fresh join on the CURRENT name is refused too (no access) —
    // 0129's acceptance, both shapes.
    const staleJoin = await joinBoardTopic(memberState, PRIVATE, versionBefore);
    await expect(staleJoin.joined, 'a join on the stale topic name is refused').rejects.toThrow();
    await closeViewer(staleJoin).catch(() => {});
    const freshJoin = await joinBoardTopic(memberState, PRIVATE);
    await expect(
      freshJoin.joined,
      'the removed member\u2019s fresh join is refused',
    ).rejects.toThrow();
    await closeViewer(freshJoin).catch(() => {});

    // ── remaining members receive again ≤ 5 s ───────────────────────────
    // The remaining member's fresh join lands on the rotated topic and the
    // next write arrives within the RFC's 5 s bound, measured ACK → wire.
    const versionAfter = (await readBoardTopicVersion(ownerState, PRIVATE)) ?? 1;
    expect(versionAfter, 'the version bumped for the remaining member').toBeGreaterThan(
      versionBefore,
    );
    const rejoined = await joinBoardTopic(ownerState, PRIVATE, versionAfter);
    const rejoinedAt = Date.now();
    await rejoined.joined;
    let healed = false;
    const arrival = new Promise<number>((resolve) => {
      rejoined.channel.on('broadcast', { event: '*' }, () => {
        if (!healed) {
          healed = true;
          resolve(Date.now());
        }
      });
    });
    const ackAt = await writeCardTitle(ownerState, PRIVATE_CARD_1, `RT-proof heal ${run}`);
    const latency =
      (await Promise.race([
        arrival,
        new Promise<number>((resolve) => setTimeout(() => resolve(Infinity), 5_000)),
      ])) - ackAt;
    expect(latency, `the remaining member's event took ${latency} ms (bound: 5000)`).toBeLessThan(
      5_000,
    );
    console.log(
      `[rt-v2-proof] row 5: rejoin ${Date.now() - rejoinedAt} ms after the version read; event ${latency} ms after ACK`,
    );
    await closeViewer(rejoined);

    await closeViewer(removed);
    await closeViewer(remaining);
    await writeCardTitle(ownerState, PRIVATE_CARD_1, 'Seed card 1');
    await olivia.context().close();
  } finally {
    // The seed's grant is back no matter which assertion failed.
    guardMiaGrant();
  }
});

test('row 7 — socket killed mid-burst: the board converges within 10 s via the catch-up', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000); // the widened reconnect window (90 s) + burst + catch-up + restore
  const run = `rtproof-${Date.now() % 100000}`;
  const ownerState = authFile('owner');

  // ── the observer (Mia, flag on): the board chat panel is open, so the
  // hub's page is live and its re-seed arm is reachable ────────────────
  // The socket kill is an IN-PAGE wrapper installed before the first
  // navigation: it tracks every real WebSocket the app opens, and the
  // test seam (`__wsTest`) can close them all and make every reconnect
  // construct against an unreachable port — an abrupt disconnect and a
  // dead network, deterministic from the test process. (Playwright's
  // setOffline never touches an established socket; the routeWebSocket
  // close proved unreliable for severing delivery.) The kill's
  // falsifiable evidence comes later: a live-wire journey never needs
  // the changes_since_board replay, so the catch-up call proves the
  // burst landed on a dead socket — the RFC's row-7 mechanism itself.
  // ── the round-4 instrumentation (maintainer ruling: root-cause from CI
  // evidence, not another blind attempt). The socket wrapper logs every
  // lifecycle event (constructed/OPEN/CLOSE/ERROR) and every realtime
  // wire message (topic + event + rev, heartbeats skipped) through the
  // page console; the test routes `[rt7]` page lines into the test log
  // so they land in the CI job output. Probe posts, renders and the
  // catch-up counter log test-side with a shared clock. The next
  // failure prints WHY.
  const t0 = Date.now();
  const catchUpCalls: { at: number }[] = [];
  page.on('request', (request) => {
    if (request.url().includes('changes_since_board')) {
      catchUpCalls.push({ at: Date.now() });
      console.log(
        `[rt7] test: changes_since_board #${catchUpCalls.length} at +${Date.now() - t0}ms`,
      );
    }
  });
  page.on('console', (msg) => {
    const text = msg.text();
    if (text.includes('[rt7]')) console.log(`[rt7-page] ${text}`);
  });
  page.on('pageerror', (err) => console.log(`[rt7-pageerror] ${String(err)}`));
  page.on('crash', () => console.log('[rt7] test: PAGE CRASHED'));
  await page.addInitScript(() => {
    const Native = globalThis.WebSocket;
    const live = new Set<WebSocket>();
    let blocked = false;
    const t0 = Date.now();
    const ts = () => `+${Date.now() - t0}ms`;
    const log = (msg: string) => console.log(`[rt7] ${ts()} ${msg}`);
    const wire = (data: unknown): string => {
      // Phoenix frames are ARRAYS: [joinRef, ref, topic, event, payload]
      // (phoenix socket.js encodes with JSON.stringify of the array).
      // Round 6's logger parsed objects — `!('event' in m)` is true for
      // every array — and silently dropped ALL frames, healthy wire
      // included. The raw payload (truncated) is logged, not cherry-
      // picked fields: the catch-up decision reads envelopes with rev,
      // and the join verdicts read phx_reply statuses.
      try {
        const m = typeof data === 'string' ? JSON.parse(data) : data;
        if (!Array.isArray(m) || m.length < 4) return '';
        const [, ref, topic, event, payload] = m;
        if (event === 'heartbeat') return '';
        const body = payload === undefined ? '' : ` ${JSON.stringify(payload).slice(0, 300)}`;
        return `event=${event} topic=${topic} ref=${ref}${body}`;
      } catch {
        return '';
      }
    };
    (globalThis as { __wsTest?: unknown }).__wsTest = {
      kill: () => {
        log(`kill: closing ${live.size} live socket(s)`);
        for (const s of live) {
          try {
            s.close();
          } catch {
            // already closing
          }
        }
        live.clear();
      },
      // While blocked every construct targets a dead port, so the ladder's
      // re-opens fail until unblock() — the outage lasts exactly as long as
      // the test needs it to.
      block: () => {
        blocked = true;
        log('block: reconnects now fail');
      },
      unblock: () => {
        blocked = false;
        log('unblock: reconnects may succeed');
      },
    };
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    (globalThis as any).WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(blocked ? 'ws://127.0.0.1:1/blocked' : url, protocols);
        log(`constructed url=${String(url)}`);
        this.addEventListener('open', () => log('socket OPEN'));
        this.addEventListener('close', (ev) => {
          live.delete(this);
          log(`socket CLOSE code=${ev.code} clean=${ev.wasClean}`);
        });
        this.addEventListener('error', () => log('socket ERROR'));
        this.addEventListener('message', (ev) => {
          // realtime-js (vsn 2) delivers broadcasts as BINARY frames; a
          // text-only logger shows a healthy wire as silent (#322). Print
          // a decoded head so topic + event stay greppable.
          if (typeof ev.data !== 'string') {
            void Promise.resolve(
              ev.data instanceof Blob ? ev.data.arrayBuffer() : (ev.data as ArrayBuffer),
            ).then((buf) => {
              const bytes = new Uint8Array(buf);
              const head = new TextDecoder()
                .decode(bytes.slice(0, 160))
                .replace(/[^\x20-\x7e]/g, '.');
              log(`recv BINARY bytes=${bytes.length} head=${head}`);
            });
            return;
          }
          const s = wire(ev.data);
          if (s) log(`recv ${s}`);
        });
        const nativeSend = Native.prototype.send;
        /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
        (this as any).send = (data: unknown) => {
          const s = wire(data);
          if (s) log(`send ${s}`);
          return nativeSend.call(this, data as Parameters<WebSocket['send']>[0]);
        };
        live.add(this);
      }
    };
  });
  await gotoHydrated(page, `/b/${BOARDS.roadmap}`);
  await expect(page.getByText('Seed card 1').first()).toBeVisible();
  await liveBoard(page).getByTitle('Board chat').click();
  await expect(
    page.locator('[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]'),
  ).toBeVisible();

  // ── the driver (Olivia): a 10-change burst through the real write path
  const olivia = await pageAs(browser, ownerState);
  await gotoHydrated(olivia, `/b/${BOARDS.roadmap}`);
  await liveBoard(olivia).getByTitle('Board chat').click();
  const composer = olivia.locator(
    '[data-placeholder="Message the board… @ to mention, # to cite a card or tag"]',
  );
  const post = async (body: string) => {
    await composer.click();
    await composer.type(body);
    await olivia.getByRole('button', { name: 'Send', exact: true }).click();
  };

  await post(`${run} 1`);
  const observerRow = page.locator('[data-msg-id]').filter({ hasText: `${run} 1` });
  await expect(observerRow).toBeVisible({ timeout: 10_000 }); // the live wire works

  // ── kill the observer's socket MID-BURST ─────────────────────────────
  type Seam = { kill(): void; block(): void; unblock(): void };
  await page.evaluate(() => {
    const seam = (globalThis as { __wsTest?: Seam }).__wsTest;
    seam?.block();
    seam?.kill();
  });
  console.log(`[rt7] test: kill issued at +${Date.now() - t0}ms`);
  for (let i = 2; i <= 11; i++) await post(`${run} ${i}`); // the burst commits on a DEAD socket
  await page.evaluate(() => {
    (globalThis as { __wsTest?: Seam }).__wsTest?.unblock();
  });
  console.log(`[rt7] test: burst committed, reconnect unblocked at +${Date.now() - t0}ms`);

  // The ladder ([1s, 2s, 5s, 10s]) now heals the socket; the channels
  // re-subscribe and the failed attempts were socket errors, never
  // refusals (#316), so nothing is denied.
  //
  // What fires the catch-up (card #322): ONLY a live event whose rev jumps
  // past the cursor (connection.ts onBroadcast; the cursor survives the
  // rejoin). Healing alone is no trigger — a blind refetch per heal would
  // break the zero-refetch contract — and an outage in which nothing was
  // committed is correctly no gap. The earlier version of this journey
  // killed the socket and let the ladder re-open it ~1 s later while the
  // burst raced that window: on a fast runner the burst committed inside
  // it (a gap, a catch-up), on a slow one (~0.8 s per post) it committed
  // after the heal, so every event arrived live and in order and the
  // probes below, being live events themselves, could never produce a
  // gap — the poll timed out with "catch-up calls=0" though nothing was
  // lost. (Run 47614562896's "zero broadcast frames" was a logger blind
  // spot: realtime-js delivers broadcasts as BINARY frames the text-only
  // wrapper never printed.) Holding the outage until the burst has
  // committed makes the gap certain; the probes below are the first live
  // events past the cursor.
  let probeNo = 0;
  await expect
    .poll(
      async () => {
        probeNo += 1;
        await post(`rtproof-heal ${run}-p${probeNo}`);
        console.log(
          `[rt7] test: probe ${probeNo} posted, catch-up calls=${catchUpCalls.length} at +${Date.now() - t0}ms`,
        );
        return catchUpCalls.length;
      },
      {
        timeout: 120_000,
        intervals: [3_000],
        message:
          'the live post-rejoin probes drove the changes_since_board catch-up (a rev gap past the frozen cursor)',
      },
    )
    .toBeGreaterThanOrEqual(1);
  const healedAt = catchUpCalls[0]!.at;
  // A regex, not `${run} `: a string hasText is whitespace-trimmed, so
  // the trailing space vanishes and the filter also counts the probes
  // (`rtproof-heal ${run}-pN`) — 12 rows the moment one renders (#319).
  await expect(
    page.locator('[data-msg-id]').filter({ hasText: new RegExp(`${run} \\d`) }),
    'all 11 burst messages within 10 s of the catch-up',
  ).toHaveCount(11, { timeout: 10_000 });
  console.log(
    `[rt-v2-proof] row 7: converged ${Date.now() - healedAt} ms after the catch-up call; catch-up calls: ${catchUpCalls.length}`,
  );

  // ── restore: the burst's and the probe's messages are deleted by
  // their author ─────────────────────────────────────────────────────────
  // Direct REST deletes (the seat's own rows, RLS-allowed): the UI's
  // hover gestures over 11 rows are slow and can miss; the chat's
  // cleanliness matters more than the delete gesture's realism.
  await deleteBurstMessages(ownerState, BOARDS.roadmap, run);
  await deleteBurstMessages(ownerState, BOARDS.roadmap, 'rtproof-heal');
  await expect(page.locator('[data-msg-id]').filter({ hasText: 'rtproof-' })).toHaveCount(0, {
    timeout: 10_000,
  });
  await olivia.context().close();
});
test('a view-only member\u2019s forged envelope is refused and changes nothing for others @smoke', async () => {
  test.setTimeout(60_000);
  const run = `rtproof-${Date.now() % 100000}`;
  const viewerState = authFile('viewer');
  const memberState = authFile('member');
  // Mia's seed edit grant on Roadmap — guarded for the same reason row 5
  // guards hers: a revoked grant refuses the member join.
  stackSql(
    `insert into public.board_access (board_id, team_id, access)
     select id, public.person_of(workspace_id, '5eed0000-0000-4000-8000-000000000003'), 'edit'
       from public.boards where id = '${BOARDS.roadmap}'
     on conflict (board_id, team_id) do update set access = 'edit'`,
  );

  // Vic (view-only on Roadmap) and Mia (edit) on the live topic.
  const vic = await joinBoardTopic(viewerState, BOARDS.roadmap);
  await vic.joined;
  const mia = await joinBoardTopic(memberState, BOARDS.roadmap);
  await mia.joined;

  // The forged write: a card-insert envelope sent BY THE BROWSER HALF —
  // exactly what the receive-only rule (A1) forbids. The write policy
  // (realtime_topic_allows) knows no data topic, so the send is refused
  // at the wire: whatever the ack says, NO subscriber may receive it.
  const forgedId = crypto.randomUUID();
  const send = await vic.channel.send({
    type: 'broadcast',
    event: 'insert',
    payload: {
      entity: 'card',
      id: forgedId,
      op: 'insert',
      row: { id: forgedId, board_id: BOARDS.roadmap, title: `FORGED ${run}`, number: 99999 },
    },
  });
  console.log(`[rt-v2-proof] forged send ack: ${JSON.stringify(send)}`);

  // Nothing for others changed: the forged card never reaches either
  // subscriber, and the topic still carries real events afterwards.
  await writeCardTitle(memberState, ROADMAP_CARD_1, `RT-proof real ${run}`);
  await expect
    .poll(() => JSON.stringify(mia.events), { timeout: 5_000 })
    .toContain(`RT-proof real ${run}`);
  expect(
    JSON.stringify(mia.events).includes(forgedId),
    'the observer received the forged envelope',
  ).toBe(false);
  expect(
    JSON.stringify(vic.events).includes(forgedId),
    'the sender\u2019s own channel received the forged envelope',
  ).toBe(false);

  await closeViewer(vic);
  await closeViewer(mia);
  // The real write's title is restored (the seed's name stays).
  await writeCardTitle(memberState, ROADMAP_CARD_1, 'Seed card 1');
});
