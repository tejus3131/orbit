#!/usr/bin/env node
// The Lighthouse budget check (card #159): Core Web Vitals lab budgets
// (LCP, CLS, TBT) for the app's public pages, measured on the built
// Worker served by `wrangler dev --local` — the same boot
// scripts/boot-worker.mjs (#253) uses, so the numbers come from the
// shipped artifact, not dev mode, with placeholder `--var` values (the
// public pages make no Supabase call — ADR-15: no credentials).
//
// Not a field measurement: lab numbers on a CI runner are orientation,
// not truth — the ceilings below catch regressions, and the app's
// own perf marks (check:perf, the perf-nightly journey) carry the
// field-side signal. INP is a field-only metric; TBT rides here as its
// accepted lab proxy. Ceilings only ever shrink; a faster page lands
// the smaller number in the same PR.
//
// Chromium comes from the pinned Playwright browsers (CHROME_PATH
// overrides). Run after `pnpm build`: pnpm check:lighthouse.

import { spawn } from 'node:child_process';
import { existsSync, globSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CONFIG = path.join(ROOT, 'dist/server/wrangler.json');
const SERVER_BUNDLE = path.join(ROOT, 'dist/server/server.js');
const PORT = Number(process.env.LIGHTHOUSE_PORT ?? 8801);
const BASE = `http://127.0.0.1:${PORT}`;
const READY_TIMEOUT_MS = 60_000;

/** The public pages measured (e2e/public-visitor.spec.ts's
 *  PUBLIC_PATHS, minus the invite page whose signed-out contract is a
 *  redirect). One row each — the app's anonymous face. */
export const PUBLIC_PAGES = ['/', '/sign-in', '/contact', '/docs/mcp', '/legal/privacy'];

/** Budget ceilings per page — LCP ms, CLS score, TBT ms (the INP lab
 *  proxy). #159 measured the baseline on the built Worker (wrangler dev
 *  --local, Chrome for Testing headless): LCP 912–928 ms, CLS ≤ 0.025,
 *  TBT ≤ 8 ms on a dev machine — but a shared CI runner measures very
 *  differently (first CI run: /sign-in TBT 223 ms, every page's LCP
 *  ~900 ms, CLS up to 0.025). The ceilings are calibrated against the
 *  CI RUNNER's own numbers with headroom for its noise, not at the
 *  local baseline: a regression toward "needs improvement" fails;
 *  ordinary runner variance does not. Only ever shrink; a faster page
 *  lands the smaller number in the same PR. */
export const BUDGETS = {
  '/': { lcp_ms: 2400, cls: 0.05, tbt_ms: 300 },
  '/sign-in': { lcp_ms: 2400, cls: 0.05, tbt_ms: 300 },
  '/contact': { lcp_ms: 2400, cls: 0.05, tbt_ms: 300 },
  '/docs/mcp': { lcp_ms: 2400, cls: 0.05, tbt_ms: 300 },
  '/legal/privacy': { lcp_ms: 2400, cls: 0.05, tbt_ms: 300 },
};

/** Lighthouse category scores are 0–1; every measured page must score
 *  >= 0.9 (the "good" band) in all four judged categories. The score
 *  already folds the audits' weights together — a metric ceiling above
 *  catches a specific regression, this catches a broad one (an a11y
 *  omission, a missing meta description) no single metric would.
 *  Floors only ever rise. */
export const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];
export const MIN_CATEGORY_SCORE = 0.9;

/** The audits we judge, by their Lighthouse audit id and metric unit. */
export const AUDITS = [
  { id: 'largest-contentful-paint', budgetKey: 'lcp_ms', scale: 1 },
  { id: 'cumulative-layout-shift', budgetKey: 'cls', scale: 1 },
  { id: 'total-blocking-time', budgetKey: 'tbt_ms', scale: 1 },
];

/** One Lighthouse result → { lcp_ms, cls, tbt_ms } (null where the
 *  audit failed to produce a numeric value — a broken measurement). */
export function metricsOf(report) {
  const metrics = {};
  for (const { id, budgetKey } of AUDITS) {
    const value = report.audits?.[id]?.numericValue;
    metrics[budgetKey] = typeof value === 'number' ? value : null;
  }
  return metrics;
}

/** One Lighthouse result → { performance, accessibility, … } category
 *  scores (null where a category has no score — a broken measurement).
 *  The CLI's `--output=json` category object carries `score` directly. */
export function categoriesOf(report) {
  const scores = {};
  for (const category of CATEGORIES) {
    const value = report.categories?.[category]?.score;
    scores[category] = typeof value === 'number' ? value : null;
  }
  return scores;
}

/** Evaluate measured metrics against the page's budget. */
export function evaluate(page, metrics, budgets = BUDGETS) {
  const budget = budgets[page];
  if (!budget) return { ok: false, failures: [`no budget for ${page}`] };
  const failures = [];
  for (const { budgetKey } of AUDITS) {
    const value = metrics[budgetKey];
    if (value === null || value === undefined) {
      failures.push(`${budgetKey}: no measurement`);
      continue;
    }
    if (value > budget[budgetKey]) {
      failures.push(
        `${budgetKey}: ${value.toFixed(budgetKey === 'cls' ? 3 : 0)} > budget ${budget[budgetKey]}`,
      );
    }
  }
  return { ok: failures.length === 0, failures };
}

/** Evaluate a page's category scores against the 0.9 floor. */
export function evaluateCategories(scores, floor = MIN_CATEGORY_SCORE) {
  const failures = [];
  for (const category of CATEGORIES) {
    const value = scores[category];
    if (value === null || value === undefined) {
      failures.push(`${category}: no score`);
      continue;
    }
    if (value < floor) {
      failures.push(`${category}: ${value.toFixed(2)} < floor ${floor}`);
    }
  }
  return { ok: failures.length === 0, failures };
}

/** Chromium from the pinned Playwright browsers (CHROME_PATH wins). */
export function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache =
    process.env.PLAYWRIGHT_BROWSERS_PATH ??
    (process.platform === 'darwin'
      ? `${process.env.HOME}/Library/Caches/ms-playwright`
      : `${process.env.HOME}/.cache/ms-playwright`);
  const patterns =
    process.platform === 'darwin'
      ? [
          `${cache}/chromium-*/chrome-mac-*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
        ]
      : [`${cache}/chromium-*/chrome-linux64/chrome`, `${cache}/chromium-*/chrome-linux/chrome`];
  for (const pattern of patterns) {
    const found = globSync(pattern)[0];
    if (found) return found;
  }
  return null;
}

const require = createRequire(import.meta.url);
const lighthouseCli = require.resolve('lighthouse/cli/index.js');

function waitForReady(deadline = Date.now() + READY_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const tick = async () => {
      if (Date.now() > deadline) return reject(new Error('wrangler dev never became ready'));
      try {
        const res = await fetch(`${BASE}/sign-in`);
        if (res.ok) return resolve();
      } catch {
        // not up yet
      }
      setTimeout(tick, 500);
    };
    tick();
  });
}

async function runLighthouse(url, chrome) {
  const args = [
    lighthouseCli,
    url,
    '--output=json',
    '--output-path=stdout',
    '--only-categories=performance,accessibility,best-practices,seo',
    `--chrome-flags=--headless=new --no-sandbox --disable-dev-shm-usage`,
  ];
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      env: { ...process.env, CHROME_PATH: chrome },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('exit', (code) =>
      code === 0 ? resolve(out) : reject(new Error(`lighthouse exited ${code} for ${url}`)),
    );
    child.on('error', reject);
  });
  return JSON.parse(result);
}

async function main() {
  if (!existsSync(CONFIG) || !existsSync(SERVER_BUNDLE)) {
    console.error('check:lighthouse: no build output — run `pnpm build` first.');
    process.exit(1);
  }
  const chrome = chromePath();
  if (!chrome) {
    console.error(
      'check:lighthouse: no Chromium found — run `pnpm test:browsers:lighthouse` or set CHROME_PATH.',
    );
    process.exit(1);
  }

  const wrangler = spawn(
    process.execPath,
    [
      path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'),
      'dev',
      '--local',
      '--config',
      CONFIG,
      '--port',
      String(PORT),
      // Placeholder vars, never read by the public pages (boot-worker #253).
      '--var',
      'SUPABASE_URL:https://supabase.invalid',
      '--var',
      'SUPABASE_PUBLISHABLE_KEY:lighthouse-check-publishable-key-placeholder',
      '--var',
      'SUPABASE_SECRET_KEY:lighthouse-check-secret-key-placeholder00000',
    ],
    { stdio: 'ignore' },
  );
  try {
    await waitForReady();
    let failed = false;
    for (const page of PUBLIC_PAGES) {
      const report = await runLighthouse(`${BASE}${page}`, chrome);
      const metrics = metricsOf(report);
      const categories = categoriesOf(report);
      const { ok, failures } = evaluate(page, metrics);
      const catVerdict = evaluateCategories(categories);
      const allOk = ok && catVerdict.ok;
      const mark = allOk ? 'ok' : 'OVER';
      const fmt = (v, digits) => (v === null || v === undefined ? '—' : v.toFixed(digits));
      const fmtScore = (v) => (v === null || v === undefined ? '—' : v.toFixed(2));
      console.log(
        `${mark.padEnd(4)} ${page.padEnd(16)} ` +
          `LCP ${fmt(metrics.lcp_ms, 0).padStart(5)} ms · CLS ${fmt(metrics.cls, 3)} · ` +
          `TBT ${fmt(metrics.tbt_ms, 0).padStart(4)} ms (INP lab proxy) · ` +
          `P ${fmtScore(categories.performance)} A ${fmtScore(categories.accessibility)} ` +
          `BP ${fmtScore(categories['best-practices'])} SEO ${fmtScore(categories.seo)}`,
      );
      for (const line of failures) console.log(`       ${line}`);
      for (const line of catVerdict.failures) console.log(`       ${line}`);
      if (!allOk) failed = true;
    }
    if (failed) process.exit(1);
  } finally {
    wrangler.kill('SIGTERM');
  }
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  main();
}
