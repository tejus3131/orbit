// Unit tests for scripts/check-perf-budgets.mjs (card #159): the mark
// classifier (warm/cold/revalidate/uncategorized), the p95 convention,
// and the evaluation's failure modes — an over-budget row, a broken
// artifact with no open marks, and the unknown-label pass-through.
import { describe, expect, it } from 'vitest';

import { DEFAULT_BUDGETS, classifyMark, evaluate, p95 } from './check-perf-budgets.mjs';

describe('classifyMark', () => {
  it('splits open marks by the warm flag', () => {
    expect(classifyMark('dashboard-open', true)).toBe('warm_open_ms');
    expect(classifyMark('board-open', false)).toBe('cold_open_ms');
  });

  it('measures a warm-less open as cold (only cache-less paths lack the flag)', () => {
    expect(classifyMark('board-chat-open', undefined)).toBe('cold_open_ms');
  });

  it('gives the notification journey its own budget row (card #139)', () => {
    expect(classifyMark('notif-card-open', undefined)).toBe('notif_card_open_ms');
    expect(DEFAULT_BUDGETS.notif_card_open_ms).toBe(200);
  });

  it('puts revalidate marks and board-refresh on the delta-apply row', () => {
    expect(classifyMark('boards-revalidate', undefined)).toBe('revalidate_ms');
    expect(classifyMark('board-refresh', undefined)).toBe('revalidate_ms');
  });

  it('leaves everything else unclassified', () => {
    expect(classifyMark('card-drawer-live', true)).toBeNull();
    expect(classifyMark('something-else', undefined)).toBeNull();
  });
});

describe('p95', () => {
  it('is nearest-rank, matching lib/perf.ts', () => {
    expect(p95([10, 20, 30, 40, 50])).toBe(50);
    expect(p95([100])).toBe(100);
    expect(p95([])).toBeNull();
  });
});

describe('evaluate', () => {
  const marks = [
    { label: 'dashboard-open', duration: 40, warm: true },
    { label: 'dashboard-open', duration: 60, warm: true },
    { label: 'board-open', duration: 2_500, warm: true },
    { label: 'boards-revalidate', duration: 120, warm: undefined },
  ];

  it('passes rows under their budgets, failing the one that is not', () => {
    const { rows, failures, empty } = evaluate(marks);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ label: 'board-open', worst: 2_500 });
    expect(empty).toBe(false);
    expect(rows.map((r) => r.label)).toEqual(['boards-revalidate', 'board-open', 'dashboard-open']);
  });

  it('fails an ENFORCED row over its budget, carrying the evidence', () => {
    const { failures } = evaluate([
      { label: 'board-open', duration: 1_400, warm: true },
      { label: 'board-open', duration: 1_600, warm: true },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      klass: 'warm_open_ms',
      label: 'board-open',
      worst: 1_600,
      budget: 100,
      ok: false,
    });
  });

  it('reports a cold-open breach (wire-bound) without failing the run', () => {
    // The same over-budget evidence as the enforced case above, on the
    // wire-bound class: the row says OVER, the run stays green — the
    // absolute verdict for cold opens is the ≥ 7-night p95 (#314).
    const { rows, failures } = evaluate([
      { label: 'board-open', duration: 1_400, warm: false },
      { label: 'board-open', duration: 1_600, warm: false },
    ]);
    expect(failures).toEqual([]);
    expect(rows[0]).toMatchObject({ ok: false, enforced: false, worst: 1_600 });
  });

  it('fails an artifact with no open marks at all (broken measurement)', () => {
    const { empty, failures } = evaluate([{ label: 'boards-revalidate', duration: 100 }]);
    expect(empty).toBe(true);
    expect(failures).toEqual([]);
  });

  it('judges against the artifact-embedded budgets when given', () => {
    const { failures } = evaluate([{ label: 'dashboard-open', duration: 150, warm: true }], {
      ...DEFAULT_BUDGETS,
      warm_open_ms: 140,
    });
    expect(failures).toHaveLength(1);
  });

  // The enforced/reported split (#314): the nightly has n = 1–2 samples
  // per label on a wire the environment swings 2–5× between runs, so
  // wire-bound classes (cold, revalidate) are REPORTED — a loud
  // ::warning::, feeding the ≥ 7-night p95 column — while the
  // wire-free classes (warm, notif) stay ENFORCED and fail the run.
  describe('enforced vs reported classes', () => {
    it('fails an enforced breach (warm open, wire-free — the cache contract)', () => {
      const { failures } = evaluate([{ label: 'board-open', duration: 500, warm: true }]);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toMatchObject({ label: 'board-open', enforced: true });
    });

    it('fails an enforced breach (notif journey, prefetched)', () => {
      const { failures } = evaluate([
        { label: 'board-open', duration: 40, warm: false },
        { label: 'notif-card-open', duration: 250 },
      ]);
      expect(failures.map((f) => f.label)).toEqual(['notif-card-open']);
    });

    it('reports a wire-bound breach without failing the run (cold open)', () => {
      const { rows, failures } = evaluate([{ label: 'board-open', duration: 2_100, warm: false }]);
      expect(failures).toEqual([]);
      expect(rows[0]).toMatchObject({ ok: false, enforced: false, budget: 1_500 });
    });

    it('reports a wire-bound breach without failing the run (revalidate)', () => {
      const { rows, failures } = evaluate([
        { label: 'board-open', duration: 100, warm: false },
        { label: 'boards-revalidate', duration: 900 },
      ]);
      expect(failures).toEqual([]);
      expect(rows.find((r) => r.label === 'boards-revalidate')).toMatchObject({
        ok: false,
        enforced: false,
      });
    });

    it('still fails the run when an enforced row breaches alongside reported ones', () => {
      const { failures } = evaluate([
        { label: 'board-open', duration: 2_100, warm: false }, // reported
        { label: 'board-open', duration: 500, warm: true }, // enforced
      ]);
      expect(failures.map((f) => f.label)).toEqual(['board-open']);
    });

    it('anchors the wire allowance on the MEDIAN cold open, not the max', () => {
      // One spiked sample (run 6's dashboard 2159) must not inflate the
      // allowance the way the max-anchored first cut did (2699).
      const { rows } = evaluate([
        { label: 'board-open', duration: 47, warm: false },
        { label: 'card-comments-open', duration: 494, warm: false },
        { label: 'board-open', duration: 1_049, warm: false },
        { label: 'dashboard-open', duration: 2_159, warm: false },
        { label: 'boards-revalidate', duration: 2_159 },
      ]);
      const row = rows.find((r) => r.label === 'boards-revalidate');
      // median(47, 494, 1049, 2159) = 771.5 → ceil(× 1.25) = 965
      expect(row.wireAllowance).toBe(965);
      expect(row.budget).toBe(965);
    });
  });
});
