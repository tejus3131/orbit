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
    { label: 'board-open', duration: 2_500, warm: false },
    { label: 'boards-revalidate', duration: 120, warm: undefined },
  ];

  it('passes rows under their budgets, failing the one that is not', () => {
    const { rows, failures, empty } = evaluate(marks);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ label: 'board-open', worst: 2_500 });
    expect(empty).toBe(false);
    expect(rows.map((r) => r.label)).toEqual(['board-open', 'boards-revalidate', 'dashboard-open']);
  });

  it('fails a row over its budget, carrying the evidence', () => {
    const { failures } = evaluate([
      { label: 'board-open', duration: 1_400, warm: false },
      { label: 'board-open', duration: 1_600, warm: false },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      klass: 'cold_open_ms',
      label: 'board-open',
      worst: 1_600,
      budget: 1_500,
      ok: false,
    });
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

  // The wire allowance (#314): on a distant deployment the revalidate
  // mark measures one fetch wave + one realtime join across the
  // worker↔Supabase wire — physics, not the app. The allowance derives
  // from the artifact's own cold opens so it adapts per night.
  describe('revalidate wire allowance', () => {
    const slowWire = [
      { label: 'board-open', duration: 555, warm: false },
      { label: 'boards-revalidate', duration: 450 },
      { label: 'board-revalidate', duration: 555 },
    ];

    it('lifts the revalidate ceiling on a slow wire, carrying the derivation', () => {
      const { rows, failures } = evaluate(slowWire);
      expect(failures).toEqual([]);
      const row = rows.find((r) => r.label === 'board-revalidate');
      expect(row.budgetBase).toBe(300);
      expect(row.wireAllowance).toBe(Math.ceil(555 * 1.25));
      expect(row.budget).toBe(Math.ceil(555 * 1.25));
    });

    it('still trips a stream-path wave regression on a slow wire', () => {
      // An extra serialized wave in the stream inflates the mark but
      // not the cold-open anchor (different code path) — the tripwire's
      // teeth, wire-adjusted.
      const { failures } = evaluate([...slowWire, { label: 'board-revalidate', duration: 1_100 }]);
      expect(failures.map((f) => f.label)).toEqual(['board-revalidate']);
    });

    it('keeps the absolute ceiling on a fast wire — the allowance never loosens', () => {
      const { failures } = evaluate([
        { label: 'board-open', duration: 66, warm: false },
        { label: 'boards-revalidate', duration: 350 },
      ]);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toMatchObject({ label: 'boards-revalidate', budget: 300 });
    });

    it('judges revalidate absolutely when the artifact has no cold opens', () => {
      const { empty, failures } = evaluate([{ label: 'boards-revalidate', duration: 100 }]);
      expect(empty).toBe(true);
      expect(failures).toEqual([]);
    });
  });
});
