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
 *  The revalidate row carries a WIRE allowance (#314): its absolute
 *  ceiling (300 ms) was calibrated where the worker↔Supabase wire is
 *  ~0 ms (the local stack). On a distant deployment the mark measures
 *  one fetch wave + one realtime join across that wire — the same
 *  physics the cold-open ceiling already admits ("bounded by physics")
 *  — and no app change can beat it. The allowance derives from the
 *  artifact ITSELF: the night's slowest cold open is what the same
 *  wire, same night, demonstrably delivered for the same fetch class
 *  (the query path), so the stream path must not cost more than
 *  1.25 × that. The anchor is the QUERY path while the judged mark is
 *  the STREAM path — an app regression (an extra serialized wave in
 *  the stream) inflates the mark but not the anchor, so it still
 *  trips, on any wire. On a fast wire 1.25 × cold ≤ 300 and the
 *  absolute ceiling stands unchanged: the allowance only ever binds
 *  when the absolute ceiling is physically unsatisfiable that night. */
export function evaluate(marks, budgets = DEFAULT_BUDGETS) {
  const WIRE_ALLOWANCE = 1.25;
  const grouped = new Map();
  let wireWave = null;
  for (const mark of marks) {
    const klass = classifyMark(mark.label, mark.warm);
    if (!klass) continue;
    if (klass === 'cold_open_ms') {
      wireWave = Math.max(wireWave ?? 0, mark.duration);
    }
    const key = `${klass}·${mark.label}`;
    if (!grouped.has(key)) grouped.set(key, { klass, label: mark.label, values: [] });
    grouped.get(key).values.push(mark.duration);
  }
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
        ok: worst !== null && budget !== undefined && worst <= budget,
      };
    })
    .sort((a, b) => a.klass.localeCompare(b.klass) || a.label.localeCompare(b.label));
  return {
    rows,
    failures: rows.filter((r) => !r.ok),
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
      const mark = row.ok ? 'ok' : 'OVER';
      const note =
        row.wireAllowance !== null && row.budget > row.budgetBase
          ? ` (base ${row.budgetBase} + wire)`
          : '';
      console.log(
        `${mark.padEnd(4)} ${row.klass.padEnd(15)} ${row.label.padEnd(22)} ` +
          `${Math.round(row.worst).toString().padStart(6)} ms p95 · n=${row.count} · ` +
          `budget ${row.budget} ms${note}`,
      );
    }
    if (empty) {
      console.error('check:perf: the artifact carries no open-path marks — broken measurement.');
      failed = true;
    }
    if (failures.length > 0) failed = true;
  }

  if (failed) process.exit(1);
}
