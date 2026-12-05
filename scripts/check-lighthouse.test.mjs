// Unit tests for scripts/check-lighthouse.mjs (card #159): the metric
// extraction from a Lighthouse report and the budget evaluation's three
// outcomes — under, over, and a broken measurement (no numeric value).
import { describe, expect, it } from 'vitest';

import { PUBLIC_PAGES, evaluate, metricsOf } from './check-lighthouse.mjs';

const REPORT = {
  audits: {
    'largest-contentful-paint': { numericValue: 920.4 },
    'cumulative-layout-shift': { numericValue: 0.0002 },
    'total-blocking-time': { numericValue: 7.9 },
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
      'tbt_ms: 500 > budget 200',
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
