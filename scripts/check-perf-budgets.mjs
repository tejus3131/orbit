#!/usr/bin/env node
// The perf-mark budget check (card #159): the app's own open-path marks
// (lib/perf.ts — perfStart/perfEnd, warm/cold attributed) evaluated
// against the budgets of docs/architecture/performance.md. The marks
// only exist in a browser, so this is NOT a PR-gate like check-bundle:
// the measurement is the perf journey's artifact (e2e/j10-perf-baseline
// → perf-journey.json, uploaded by the perf-nightly workflow), and this
// script is the tripwire that turns a regression in it into a red run.
//
// The artifact carries its own reference (the budgets the journey
// embedded); these defaults mirror it — the journey's BUDGETS table and
// docs/architecture/performance.md must stay in step. Ceilings only
// ever shrink; landing a faster path means landing the smaller number
// in the same PR.
//
// Run: node scripts/check-perf-budgets.mjs [artifact.json …] (no args →
// the journey's test-results/**/perf-journey.json).

import { existsSync, readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import path from 'node:path';

/** Budget ceilings in ms, keyed by mark class — the rows of
 *  docs/architecture/performance.md → Budgets. */
export const DEFAULT_BUDGETS = {
  warm_open_ms: 100,
  cold_open_ms: 1500,
  revalidate_ms: 300,
  // The notification journey (card #139): click → card open, with the
  // arrival's prefetch warm underneath it. Its own class — the warm/cold
  // split of the plain open marks would either flatter it (warm open's
  // 100 ms is a paint-from-cache bound, not a journey bound) or misread
  // it (the warm flag rides cachedStream, and this composed mark has no
  // single cache to ask).
  notif_card_open_ms: 200,
};

/** Which class a mark belongs to. Open marks (lib/cache.ts's
 *  cachedStream callers: dashboard/board/ws-detail/chat/timeline/
 *  comments) carry warm — true = painted from the cache. A `-open`
 *  sample without a warm flag is measured as cold (conservative: the
 *  only marks that lack the flag have no cache, so they fetched).
 *  `-revalidate` marks and board-refresh are the delta-apply row. */
export function classifyMark(label, warm) {
  if (label === 'notif-card-open') return 'notif_card_open_ms';
  if (label.endsWith('-open')) return warm === true ? 'warm_open_ms' : 'cold_open_ms';
  if (label.endsWith('-revalidate') || label === 'board-refresh') return 'revalidate_ms';
  return null;
}

/** Nearest-rank p95 — the same quantile convention as lib/perf.ts. */
export function p95(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
}

/** Group the journey's marks into class·label rows and judge each
 *  against its budget. Rows carry the samples' count and worst value so
 *  the report explains itself.
 *
 *  Enforced vs reported (#314). The ceilings were calibrated where the
 *  worker↔Supabase wire is ~0 ms (the local stack) and where each label
 *  carries many samples. The nightly has neither: n = 1–2 samples per
 *  label, on a wire the environment swings 2–5× between runs (runs 5 vs
 *  6, same code minutes apart: every server function uniformly ~2×,
 *  runner colo PDX → IAD, warm opens unchanged at 2–12 ms). A code
 *  regression inflates specific paths; the environment inflates
 *  everything at once — but a per-night absolute ceiling cannot tell
 *  the two apart at n = 1, and docs/architecture/performance.md assigns
 *  the absolute verdict for preview to the p95 over ≥ 7 nights
 *  (target.md's maintainer-filled column), not to one night. So:
 *
 *  - ENFORCED (a breach fails the run): `warm_open_ms` and
 *    `notif_card_open_ms` — the cache contract and the composed
 *    notification journey. Their marks are wire-free or prefetched
 *    (2–17 ms across every run), so a breach is the app's, always.
 *  - REPORTED (a breach prints a loud ::warning:: annotation and an
 *    OVER row, but does not fail the run): `cold_open_ms` and
 *    `revalidate_ms` — the wire-bound classes. Their absolute numbers
 *    accumulate into the ≥ 7-night p95 column, where the documented
 *    verdict happens; a sustained regression is the same warning every
 *    night, impossible to miss in the p95 table.
 *
 *  The wire allowance (the night's median cold open × 1.25, printed as
 *  `base N + wire`) stays in the report as context: it shows what the
 *  same night's query path demonstrably delivered, so a reported OVER
 *  row can be read against the wire it rode. The MEDIAN anchors it, not
 *  the max — one spiked sample (run 6's dashboard-open 2159 ms) must
 *  not inflate the allowance the way the max-anchored first cut let it
 *  (2699 ms). */
export const ENFORCED_CLASSES = new Set(['warm_open_ms', 'notif_card_open_ms']);

export function evaluate(marks, budgets = DEFAULT_BUDGETS) {
  const WIRE_ALLOWANCE = 1.25;
  const grouped = new Map();
  const coldSamples = [];
  for (const mark of marks) {
    const klass = classifyMark(mark.label, mark.warm);
    if (!klass) continue;
    if (klass === 'cold_open_ms') coldSamples.push(mark.duration);
    const key = `${klass}·${mark.label}`;
    if (!grouped.has(key)) grouped.set(key, { klass, label: mark.label, values: [] });
    grouped.get(key).values.push(mark.duration);
  }
  // The night's median cold open — what the wire demonstrably delivered
  // for a query wave. Median, not max: one spiked sample must not move
  // the anchor (see the doc comment above).
  const sorted = [...coldSamples].sort((a, b) => a - b);
  const wireWave =
    sorted.length === 0
      ? null
      : sorted.length % 2 === 1
        ? sorted[(sorted.length - 1) / 2]
        : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const effectiveBudget = (klass, ceiling) => {
    if (klass !== 'revalidate_ms' || wireWave === null) return { budget: ceiling, allowance: null };
    const allowance = Math.ceil(wireWave * WIRE_ALLOWANCE);
    return { budget: Math.max(ceiling, allowance), allowance };
  };
  const rows = [...grouped.values()]
    .map(({ klass, label, values }) => {
      const worst = p95(values);
      const { budget, allowance } = effectiveBudget(klass, budgets[klass]);
      return {
        klass,
        label,
        count: values.length,
        worst,
        budget,
        budgetBase: budgets[klass],
        wireAllowance: allowance,
        enforced: ENFORCED_CLASSES.has(klass),
        ok: worst !== null && budget !== undefined && worst <= budget,
      };
    })
    .sort((a, b) => a.klass.localeCompare(b.klass) || a.label.localeCompare(b.label));
  return {
    rows,
    // Only an ENFORCED breach fails the run; wire-bound breaches are
    // reported (the CLI annotates them) for the ≥ 7-night p95 verdict.
    failures: rows.filter((r) => !r.ok && r.enforced),
    // A journey that recorded no open marks at all is a broken
    // measurement, not a pass — fail it so the red run says so.
    empty: !rows.some((r) => r.klass === 'warm_open_ms' || r.klass === 'cold_open_ms'),
  };
}

function findArtifacts(paths) {
  if (paths.length > 0) return paths;
  const found = globSync('test-results/**/perf-journey.json');
  if (found.length === 0) {
    console.error('check:perf: no perf-journey.json — run the perf journey first.');
    process.exit(1);
  }
  return found;
}

// The CLI half runs only when invoked directly (the unit tests import
// the pure functions above).
if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  const artifacts = findArtifacts(process.argv.slice(2));
  let failed = false;
  for (const file of artifacts) {
    if (!existsSync(file)) {
      console.error(`check:perf: ${file} not found.`);
      failed = true;
      continue;
    }
    const artifact = JSON.parse(readFileSync(file, 'utf8'));
    const budgets = { ...DEFAULT_BUDGETS, ...artifact.budgets };
    const { rows, failures, empty } = evaluate(artifact.marks ?? [], budgets);
    console.log(`check:perf: ${file} (${rows.length} budgeted label rows)`);
    for (const row of rows) {
      const mark = row.ok ? 'ok' : row.enforced ? 'OVER' : 'warn';
      const note =
        row.wireAllowance !== null && row.budget > row.budgetBase
          ? ` (base ${row.budgetBase} + wire)`
          : '';
      console.log(
        `${mark.padEnd(4)} ${row.klass.padEnd(15)} ${row.label.padEnd(22)} ` +
          `${Math.round(row.worst).toString().padStart(6)} ms p95 · n=${row.count} · ` +
          `budget ${row.budget} ms${note}`,
      );
      // A wire-bound breach is reported, not failed: the absolute
      // verdict for these classes is the ≥ 7-night p95 column
      // (performance.md → the #314 note). The annotation keeps it
      // visible on every night it happens.
      if (!row.ok && !row.enforced) {
        console.log(
          `::warning::perf budget (reported, wire-bound): ${row.label} ` +
            `${Math.round(row.worst)} ms > ${row.budget} ms p95 — feeds the ` +
            `≥7-night p95 column; a sustained breach is the regression signal`,
        );
      }
    }
    if (empty) {
      console.error('check:perf: the artifact carries no open-path marks — broken measurement.');
      failed = true;
    }
    if (failures.length > 0) failed = true;
  }

  if (failed) process.exit(1);
}
