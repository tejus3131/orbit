// Perf mark tests: the recorder contract the debug panel relies on —
// durations land, once per open, capped, and the warm/cold flag reaches
// the telemetry sink untouched (cachedStream, lib/cache.ts, owns the
// open marks over cached streams).
import { afterEach, describe, expect, it } from 'vitest';

import {
  perfCancel,
  perfClear,
  perfEnd,
  perfInFlight,
  perfStart,
  perfStats,
  perfTrack,
  setPerfSink,
} from './perf';

const stat = (label: string) => perfStats().find((row) => row.label === label);

describe('perf marks', () => {
  afterEach(() => {
    perfClear();
  });

  it('records a duration for a start/end pair', () => {
    perfStart('t-pair');
    const ms = perfEnd('t-pair');
    expect(ms).not.toBeNull();
    expect(ms).toBeGreaterThanOrEqual(0);
    expect(stat('t-pair')).toMatchObject({ count: 1 });
    expect(stat('t-pair')!.last).toBe(ms);
    expect(perfInFlight()).toEqual([]);
  });

  it('cancels an open mark without recording (an abandoned open is not a sample)', () => {
    const token = perfStart('t-cancel');
    expect(perfInFlight()).toContain('t-cancel');
    perfCancel('t-cancel', token);
    expect(stat('t-cancel')).toBeUndefined();
    expect(perfInFlight()).toEqual([]);
  });

  it('ignores an end without a start', () => {
    expect(perfEnd('t-orphan')).toBeNull();
    expect(stat('t-orphan')).toBeUndefined();
  });

  it('replaces a dangling start: the newest open wins, stale ends no-op', () => {
    const stale = perfStart('t-overwrite');
    const live = perfStart('t-overwrite');
    // The displaced open's completion must not consume the live mark.
    expect(perfEnd('t-overwrite', stale)).toBeNull();
    expect(perfInFlight()).toContain('t-overwrite');
    expect(perfEnd('t-overwrite', live)).not.toBeNull();
    expect(perfEnd('t-overwrite')).toBeNull();
    expect(stat('t-overwrite')!.count).toBe(1);
  });

  it('a stale tracked fetch cannot consume a newer open (the timeline race)', async () => {
    let resolveFirst: (value: number) => void = () => {};
    const first = perfTrack(
      't-race',
      () =>
        new Promise<number>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    // The user closes and reopens before the first fetch resolves: the
    // second open replaces the mark, then resolves.
    const second = perfTrack('t-race', () => Promise.resolve(2));
    await second;
    // NOW the first (stale) fetch resolves — it must record nothing.
    resolveFirst(1);
    await first;
    expect(stat('t-race')!.count).toBe(1);
  });

  it('tracks a promise and passes its value through', async () => {
    const value = await perfTrack('t-track', async () => 42);
    expect(value).toBe(42);
    expect(stat('t-track')).toMatchObject({ count: 1 });
  });

  it('records a failed track too (slow failures are slow opens)', async () => {
    await expect(
      perfTrack('t-fail', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(stat('t-fail')).toMatchObject({ count: 1 });
  });

  it('rides the warm flag through the sink — the recorder is its only source', () => {
    const taps: Array<{ label: string; warm?: boolean }> = [];
    setPerfSink((label, _duration, _at, warm) => taps.push({ label, warm }));
    try {
      perfEnd('t-warm', perfStart('t-warm'), true);
      perfEnd('t-cold', perfStart('t-cold'), false);
      perfEnd('t-plain', perfStart('t-plain'));
      expect(taps).toEqual([
        { label: 't-warm', warm: true },
        { label: 't-cold', warm: false },
        { label: 't-plain', warm: undefined },
      ]);
    } finally {
      setPerfSink(null);
    }
  });

  it('caps the buffer per label at 100 samples', () => {
    for (let i = 0; i < 130; i++) {
      perfStart('t-cap');
      perfEnd('t-cap');
    }
    expect(stat('t-cap')!.count).toBe(100);
  });

  it('keeps the distribution ordered: p50 ≤ p95 ≤ max', () => {
    // Durations are scheduling-dependent (~0ms each), so the assertion is
    // the invariant the panel relies on: the quantiles are non-decreasing
    // and never exceed the max, whatever the window holds.
    for (let i = 0; i < 20; i++) {
      perfStart('t-quantile');
      perfEnd('t-quantile');
    }
    const row = stat('t-quantile')!;
    expect(row.count).toBe(20);
    expect(row.max).toBeGreaterThanOrEqual(row.p95);
    expect(row.p95).toBeGreaterThanOrEqual(row.p50);
    expect(row.p50).toBeGreaterThanOrEqual(0);
  });

  it('clear drops everything', () => {
    perfStart('t-clear');
    perfEnd('t-clear');
    perfClear();
    expect(perfStats()).toEqual([]);
  });
});
