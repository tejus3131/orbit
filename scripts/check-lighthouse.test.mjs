// Unit tests for scripts/check-lighthouse.mjs (card #159): the metric
// extraction from a Lighthouse report, the budget evaluation's three
// outcomes — under, over, and a broken measurement (no numeric value) —
// and the category-score floor (>= 0.9 per judged category).
import { describe, expect, it } from 'vitest';

import {
  PUBLIC_PAGES,
  categoriesOf,
  evaluate,
  evaluateCategories,
  metricsOf,
} from './check-lighthouse.mjs';

const REPORT = {
  audits: {
    'largest-contentful-paint': { numericValue: 920.4 },
    'cumulative-layout-shift': { numericValue: 0.0002 },
    'total-blocking-time': { numericValue: 7.9 },
  },
  categories: {
    performance: { score: 0.98 },
    accessibility: { score: 0.95 },
    'best-practices': { score: 1 },
    seo: { score: 0.92 },
  },
};

describe('metricsOf', () => {
  it('picks the three budgeted audits by id', () => {
    expect(metricsOf(REPORT)).toEqual({ lcp_ms: 920.4, cls: 0.0002, tbt_ms: 7.9 });
  });

  it('yields null where an audit has no numeric value (broken measurement)', () => {
    const broken = { audits: { 'largest-contentful-paint': { score: 0.9 } } };
    expect(metricsOf(broken)).toEqual({ lcp_ms: null, cls: null, tbt_ms: null });
    expect(metricsOf({})).toEqual({ lcp_ms: null, cls: null, tbt_ms: null });
  });
});

describe('categoriesOf', () => {
  it('reads the four judged category scores', () => {
    expect(categoriesOf(REPORT)).toEqual({
      performance: 0.98,
      accessibility: 0.95,
      'best-practices': 1,
      seo: 0.92,
    });
  });

  it('yields null where a category has no score (broken measurement)', () => {
    expect(categoriesOf({ categories: { performance: {} } })).toEqual({
      performance: null,
      accessibility: null,
      'best-practices': null,
      seo: null,
    });
    expect(categoriesOf({})).toEqual({
      performance: null,
      accessibility: null,
      'best-practices': null,
      seo: null,
    });
  });
});

describe('evaluateCategories', () => {
  it('passes a healthy report', () => {
    expect(evaluateCategories(categoriesOf(REPORT)).ok).toBe(true);
  });

  it('fails each category under the floor, with the evidence', () => {
    const { failures, ok } = evaluateCategories({
      performance: 0.9,
      accessibility: 0.89,
      'best-practices': 0.5,
      seo: null,
    });
    expect(ok).toBe(false);
    expect(failures).toEqual([
      'accessibility: 0.89 < floor 0.9',
      'best-practices: 0.50 < floor 0.9',
      'seo: no score',
    ]);
  });
});

describe('evaluate', () => {
  it('passes the measured baseline against the ceilings', () => {
    for (const page of PUBLIC_PAGES) {
      expect(evaluate(page, metricsOf(REPORT)).ok).toBe(true);
    }
  });

  it('fails each budgeted metric it exceeds, with the evidence', () => {
    const { failures } = evaluate('/sign-in', { lcp_ms: 3_000, cls: 0.2, tbt_ms: 500 });
    expect(failures).toEqual([
      'lcp_ms: 3000 > budget 2400',
      'cls: 0.200 > budget 0.05',
      'tbt_ms: 500 > budget 300',
    ]);
  });

  it('treats a missing measurement as a failure, not a pass', () => {
    const { failures, ok } = evaluate('/', { lcp_ms: null, cls: 0, tbt_ms: 0 });
    expect(ok).toBe(false);
    expect(failures).toContain('lcp_ms: no measurement');
  });

  it('fails a page with no budget row', () => {
    expect(evaluate('/invite/x', { lcp_ms: 1, cls: 0, tbt_ms: 0 })).toEqual({
      ok: false,
      failures: ['no budget for /invite/x'],
    });
  });
});
