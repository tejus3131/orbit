// The 1,000-card column trace (card #139): a CPU-THROTTLED Playwright
// measurement of a long column scrolling under the windowed rendering.
//
// THIS IS EMULATION, NOT A DEVICE: the CPU is throttled 4× through
// CDP (Emulation.setCPUThrottlingRate) on desktop Chromium — a proxy
// for a mid-range phone's single-core pain, nothing more. The real
// mid-range Android trace is the maintainer's (the card says so); this
// script exists so the emulation half is reproducible and its summary
// comparable run to run.
//
// Prereq: a signed-in storageState (the perf setup writes
// e2e/.auth/perf.json) and a board whose widest column holds ≥ 1,000
// cards (local one-off: seed board 1 has 200; the trace run that
// produced the committed summary inserted 800 more via SQL — the
// summary's meta records what ran).
//
// Run: node scripts/trace-column.mjs [boardUrl]   (default the seeded
// Roadmap; BOARD_URL env overrides).
import { mkdirSync, writeFileSync } from 'node:fs';

import { chromium, devices } from '@playwright/test';

const CPU_THROTTLE = 4;
const SCROLL_SECONDS = 6;

const url =
  process.argv[2] ??
  process.env.BOARD_URL ??
  'http://localhost:3000/b/5eed0000-0000-4000-8003-000000000001';

const browser = await chromium.launch();
const context = await browser.newContext({
  ...devices['Desktop Chrome'],
  storageState: 'e2e/.auth/perf.json',
});
await context.addCookies([]); // (Access headers ride per-request headers on deployed targets only)
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
// THE EMULATION LABEL: every number below was produced under this.
await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.locator('article[data-card]').first().waitFor({ timeout: 30_000 });

// The windowing proof: how many card nodes the busiest column actually
// rendered for a 1,000-card board (windowed: the window + spacers; full
// render: the world).
const counts = await page.evaluate(() => {
  const columns = [...document.querySelectorAll('[data-column]')];
  return columns.map((col) => ({
    cards: col.querySelectorAll('[data-card]').length,
    spacers: col.querySelectorAll('[aria-hidden="true"]').length,
  }));
});
const busiest = counts.reduce((a, b) => (b.cards > a.cards ? b : a), { cards: 0, spacers: 0 });

// The scroll: bottom → top → bottom of the busiest column, collecting
// frame intervals. rAF deltas over ~16.7 ms are dropped frames under
// the throttle; the summary reports the median interval and the share
// of frames that would keep 60 fps.
const scroll = await page.evaluate(async (seconds) => {
  const col = [...document.querySelectorAll('[data-cards-scroll]')].sort(
    (a, b) => b.scrollHeight - a.scrollHeight,
  )[0];
  if (!col) return null;
  const intervals = [];
  let last = performance.now();
  let raf = 0;
  const tick = (t) => {
    intervals.push(t - last);
    last = t;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  const end = performance.now() + seconds * 1000;
  const step = 900;
  let down = true;
  while (performance.now() < end) {
    col.scrollTop += down ? step : -step;
    if (col.scrollTop + col.clientHeight >= col.scrollHeight - 1) down = false;
    if (col.scrollTop <= 0) down = true;
    await new Promise((r) => setTimeout(r, 16));
  }
  cancelAnimationFrame(raf);
  return intervals;
}, SCROLL_SECONDS);

const sorted = [...scroll].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)];
const kept60 = scroll.filter((d) => d <= 20).length / scroll.length;

const summary = {
  meta: {
    at: new Date().toISOString(),
    url,
    emulation: `CPU throttled ${CPU_THROTTLE}x via CDP on desktop Chromium — EMULATED, not a real device`,
    note: 'The real mid-range Android trace is the maintainer\u2019s (card #139).',
  },
  windowing: {
    busiestColumnRenderedCards: busiest.cards,
    spacerCount: busiest.spacers,
    windowed: busiest.cards < 200,
  },
  scroll: {
    frames: scroll.length,
    medianFrameIntervalMs: Math.round(median * 10) / 10,
    framesWithin20Ms: Math.round(kept60 * 1000) / 10 + '%',
  },
};

mkdirSync('test-results', { recursive: true });
writeFileSync('test-results/column-trace-summary.json', JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));

await browser.close();
