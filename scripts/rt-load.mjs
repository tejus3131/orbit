// The rt v2 load script (card #294, RT14): the RFC § Performance
// budget's driver — N concurrent viewers on one board (default 25), a
// sustained 2 changes/sec and a 10-change burst — the maintainer runs
// against preview (or the local stack) and reads the RFC's rows off the
// printed verdict. Rows 5 and 7 are the automated journeys'
// (e2e/rt-v2-proof.spec.ts); this script covers what needs LOAD:
//
//   row 1 — realtime connections: this run opens VIEWERS + 1 driver
//           sockets; the project usage page (Supabase dashboard) shows
//           the peak DURING the run — read it while it runs.
//   row 2 — rt_event_latency: the driver's write ACK → its own event
//           handler, p50/p95 across the sustained phase and the burst.
//   row 3 — sustained rate: events/s at the driver's listener (25
//           viewers × the write rate), disconnects surfaced per viewer.
//   row 4 — join p50/p95 across the viewers' private-topic joins, and
//           any refused join (too_many_joins shows as a join error).
//   row 6 — the mutating write's own p50/p95 (the trigger rides every
//           write; a triggerless baseline needs the pre-deploy stack —
//           record both runs and diff, never assume).
//
// Credentials — NOTHING secret is read from the repo (A10). The
// maintainer supplies the seat at runtime, one of:
//   * RT_LOAD_TOKEN — the seat's access token, copied from a signed-in
//     browser's localStorage (`sb-<project-ref>-auth-token` →
//     `.access_token`), or
//   * RT_LOAD_STORAGE — a Playwright storageState JSON saved from a
//     real sign-in (the journeys' e2e/.auth/*.json shape).
// The seat needs board access to RT_LOAD_BOARD (its events are the
// measurement). The token is never printed; verdicts carry counts and
// milliseconds only.
//
// Usage:
//   RT_LOAD_URL=https://<preview-origin> \
//   RT_LOAD_BOARD=<board uuid> \
//   RT_LOAD_TOKEN=<access token> \
//   pnpm load:rt
import process from 'node:process';

import { readFileSync } from 'node:fs';

import { createClient } from '@supabase/supabase-js';

const VIEWERS = Number(process.env.RT_LOAD_VIEWERS ?? 25);
const RATE_PER_SEC = Number(process.env.RT_LOAD_RATE ?? 2);
const SUSTAIN_SECONDS = Number(process.env.RT_LOAD_SECONDS ?? 30);
const BURST = 10;

const origin = process.env.RT_LOAD_URL ?? '';
const boardId = process.env.RT_LOAD_BOARD ?? '';

if (!/^https?:\/\//.test(origin) || !/^[0-9a-f-]{36}$/.test(boardId)) {
  console.error(
    '[rt-load] pass RT_LOAD_URL (the deployed origin) and RT_LOAD_BOARD (a board uuid you can read).',
  );
  process.exit(1);
}

// ── the seat: token from the env, never from the repo ──────────────────
function seatToken() {
  if (process.env.RT_LOAD_TOKEN) return process.env.RT_LOAD_TOKEN;
  if (process.env.RT_LOAD_STORAGE) {
    const state = JSON.parse(readFileSync(process.env.RT_LOAD_STORAGE, 'utf8'));
    // The app persists the session as the `sb-<ref>-auth-token` cookie
    // (supabase-ssr, `base64-` prefixed JSON, chunked past ~3 KB into
    // `.0`/`.1`/… — reassembled in chunk order, the e2e fixture rule).
    const parts = (state.cookies ?? [])
      .filter((c) => /sb-.*-auth-token(\.\d+)?$/.test(c.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const sessionOf = (raw) => {
      const json = raw.startsWith('base64-')
        ? Buffer.from(raw.slice('base64-'.length), 'base64url').toString('utf8')
        : decodeURIComponent(raw);
      return JSON.parse(json);
    };
    const tokenOf = (session) => session.access_token ?? session.currentSession?.access_token;
    if (parts.length > 0) {
      try {
        const joined = parts
          .map((c) => c.value)
          .join('')
          .trim();
        const token = tokenOf(sessionOf(joined));
        if (typeof token === 'string' && token.length > 0) return token;
      } catch {
        // fall through to the localStorage shapes
      }
    }
    for (const o of state.origins ?? []) {
      for (const entry of o.localStorage ?? []) {
        if (!entry.name.includes('-auth-token')) continue;
        try {
          const token = tokenOf(JSON.parse(entry.value));
          if (typeof token === 'string' && token.length > 0) return token;
        } catch {
          // not the session entry — keep looking
        }
      }
    }
  }
  console.error(
    '[rt-load] pass RT_LOAD_TOKEN (the seat\u2019s access token) or RT_LOAD_STORAGE (a storageState json).',
  );
  process.exit(1);
}

const token = seatToken();

// The publishable key: the token's `iss` claim names the Supabase
// project; the key itself is read from the target's own CORS-preflight
// response — no key is stored in this repo (A10). The apikey header is
// required by PostgREST/Realtime, so the key is recovered from the
// running target at startup, the way a browser first visiting the app
// receives it baked into its bundle.
const iss = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).iss ?? '';
const supabaseUrl = new URL(iss.replace(/\/auth\/v1\/?$/, '')).origin;

// The app's client bundle hardcodes the publishable key; on a deployed
// target the shell ships it in the clear (it is a public value), so the
// script reads it from the app's own HTML rather than asking the
// maintainer to paste a second value.
async function publishableKey() {
  const html = await (await fetch(origin)).text();
  const match = html.match(/sb_publishable_[A-Za-z0-9_]+/) ?? html.match(/"anon","?([^"]+)/);
  if (match) return match[0];
  console.error(
    '[rt-load] could not read the publishable key from the target\u2019s HTML — pass SB_PUBLISHABLE_KEY.',
  );
  return process.env.SB_PUBLISHABLE_KEY ?? null;
}

const apiKey = process.env.SB_PUBLISHABLE_KEY ?? (await publishableKey());
if (!apiKey) process.exit(1);

function client() {
  // The seat's token rides EVERY call: the global Authorization header
  // covers PostgREST (reads, writes, the version probe), and the
  // explicit realtime.setAuth puts it on the socket before any private
  // join (L1). The local/preview JWT outlives the run, so a fixed
  // header is safe here.
  return createClient(supabaseUrl, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { authorization: `Bearer ${token}` } },
    realtime: { params: { eventsPerSecond: 1000 } },
  });
}

// ── join one viewer; returns its counters ──────────────────────────────
async function spawnViewer(index, version) {
  const c = client();
  c.realtime.setAuth(token);
  const topic = `board:${boardId}:${version}`;
  const channel = c.channel(topic, { config: { private: true } });
  const stats = {
    index,
    topic,
    events: 0,
    joinMs: null,
    error: null,
    closed: false,
    channel,
    client: c,
  };
  const startedAt = Date.now();
  channel
    .on('broadcast', { event: '*' }, () => {
      stats.events += 1;
    })
    .on('close', () => {
      stats.closed = true;
    });
  await new Promise((resolve) => {
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        stats.joinMs = Date.now() - startedAt;
        resolve();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        stats.error = status;
        resolve();
      }
    });
  });
  return stats;
}

const p50 = (values) => quantile(values, 0.5);
const p95 = (values) => quantile(values, 0.95);
function quantile(values, q) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}

// ── run ─────────────────────────────────────────────────────────────────
console.log(
  `[rt-load] target ${origin} board ${boardId}: ${VIEWERS} viewers, ${RATE_PER_SEC}/s for ${SUSTAIN_SECONDS}s, then a ${BURST}-change burst.`,
);

const probe = client();
probe.realtime.setAuth(token);
const { data: versionRow, error: versionError } = await probe
  .from('realtime_topic_versions')
  .select('version')
  .eq('scope', 'board')
  .eq('scope_id', boardId)
  .maybeSingle();
if (versionError) {
  console.error(`[rt-load] the version read failed: ${versionError.message}`);
  process.exit(1);
}
const version = Number(versionRow?.version ?? 1);
await probe.realtime.disconnect();
console.log(`[rt-load] topic version ${version}`);

// The 25 joins (row 4) are deliberately SIMULTANEOUS — the policy-on
// private join is the thing under load.
const joinStart = Date.now();
const viewers = await Promise.all(
  Array.from({ length: VIEWERS }, (_, i) => spawnViewer(i, version)),
);
const joined = viewers.filter((v) => v.joinMs !== null);
const refused = viewers.filter((v) => v.error !== null);
console.log(
  `[rt-load] joins: ${joined.length}/${VIEWERS} ok in ${Date.now() - joinStart} ms; join p50 ${p50(
    joined.map((v) => v.joinMs),
  )} ms, p95 ${p95(joined.map((v) => v.joinMs))} ms; refused: ${refused.map((v) => v.error).join(',') || 'none'}`,
);

// The driver: its own listener measures ACK → event (row 2) while its
// writes go through the table the triggers watch (every writer fires).
const driver = client();
driver.realtime.setAuth(token);
let driverEvents = 0;
const driverChannel = driver.channel(`board:${boardId}:${version}`, {
  config: { private: true },
});
driverChannel.on('broadcast', { event: '*' }, () => {
  driverEvents += 1;
});
const driverReady = new Promise((resolve) =>
  driverChannel.subscribe((s) => s === 'SUBSCRIBED' && resolve()),
);
await driverReady;

// A card the driver may rename: the seat needs edit; the first card of
// the board's first list is named by the board itself — read one.
const { data: card } = await driver
  .from('cards')
  .select('id,title')
  .eq('board_id', boardId)
  .limit(1)
  .maybeSingle();
if (!card) {
  console.error('[rt-load] the seat can read no card on that board — check its access.');
  process.exit(1);
}
console.log(`[rt-load] driver card ${card.id} ("${card.title}")`);

const latencies = [];
const writeMs = [];
let writeErrors = 0;

async function driveOnce(label) {
  const t0 = Date.now();
  const { error } = await driver
    .from('cards')
    .update({ title: `rt-load ${label} ${t0 % 100000}` })
    .eq('id', card.id);
  const ackAt = Date.now();
  if (error) {
    writeErrors += 1;
    return;
  }
  writeMs.push(ackAt - t0);
  // The event wait: the driver's own listener, 5 s budget (the spike
  // page's rule — a miss is recorded, never guessed).
  const deadline = ackAt + 5_000;
  const seenBefore = driverEvents;
  while (Date.now() < deadline) {
    if (driverEvents > seenBefore) {
      latencies.push(Date.now() - ackAt);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

console.log(`[rt-load] sustained phase: ${RATE_PER_SEC}/s for ${SUSTAIN_SECONDS}s…`);
const sustainStart = Date.now();
const sustainWrites = RATE_PER_SEC * SUSTAIN_SECONDS;
for (let i = 0; i < sustainWrites; i++) {
  await driveOnce(`s${i}`);
  const pace = sustainStart + ((i + 1) * 1000) / RATE_PER_SEC;
  const drift = pace - Date.now();
  if (drift > 0) await new Promise((resolve) => setTimeout(resolve, drift));
}
const sustainSeconds = (Date.now() - sustainStart) / 1000;

console.log(`[rt-load] burst: ${BURST} changes…`);
const burstStart = Date.now();
const burstLatencies = [];
const latenciesBefore = latencies.length;
for (let i = 0; i < BURST; i++) await driveOnce(`b${i}`);
burstLatencies.push(...latencies.slice(latenciesBefore));

await driver.realtime.disconnect();
const eventsPerSec = (driverEvents / sustainSeconds).toFixed(1);

// ── the verdict ─────────────────────────────────────────────────────────
const disconnected = viewers.filter((v) => v.closed).length;
const verdict = {
  target: origin,
  label: origin.includes('localhost') ? 'local' : 'deployed',
  viewers: VIEWERS,
  row1_connections: VIEWERS + 1, // cross-check the project usage page during the run
  row2_event_latency_ms: {
    sustained: {
      p50: p50(latencies.slice(0, latenciesBefore)),
      p95: p95(latencies.slice(0, latenciesBefore)),
    },
    burst: { p50: p50(burstLatencies), p95: p95(burstLatencies) },
    misses: sustainWrites + BURST - latencies.length,
  },
  row3_rate: {
    driver_events: driverEvents,
    events_per_sec_at_driver: eventsPerSec,
    viewer_disconnects: disconnected,
    write_errors: writeErrors,
  },
  row4_joins_ms: {
    ok: joined.length,
    refused: refused.length,
    p50: p50(joined.map((v) => v.joinMs)),
    p95: p95(joined.map((v) => v.joinMs)),
  },
  row6_write_ms: {
    p50: p50(writeMs),
    p95: p95(writeMs),
    note: 'PostgREST write incl. trigger; no triggerless baseline',
  },
};
console.log('[rt-load] verdict (RFC § Performance budget rows 1/2/3/4/6):');
console.log(JSON.stringify(verdict, null, 2));

await Promise.all(viewers.map((v) => v.client.realtime.disconnect()));
