// refreshOnJoin's contract (#251): a live wire's rising 'connected' edge
// — the first value of a mount or a reconnect — schedules ONE
// revision-gated refresh after a short grace (writes landing inside the
// connection's missed-echo window are durable by then, and the fold
// retires a stranded op in the same pass). Held 'connected' stays quiet
// (no refresh storms), other statuses stay quiet, a reconnect re-arms,
// and disposing the owner cancels a pending refresh.
import { describe, expect, it, vi } from 'vitest';
import { createRoot, createSignal, flush } from 'solid-js';

import { refreshOnJoin } from './join-refresh';

/** Solid 2 batches effect re-runs; a bare root needs the queue drained
 *  by hand between transitions (the app's render loop does this). */
const settle = () => flush();

describe('refreshOnJoin', () => {
  it('refreshes once per rising connected edge, after the grace', async () => {
    vi.useFakeTimers();
    try {
      const refresh = vi.fn(async () => {});
      const [wire, setWire] = createSignal('waiting');
      const dispose = createRoot((d) => {
        refreshOnJoin(wire, () => 'board-1', refresh);
        return d;
      });

      setWire('connected');
      settle();
      await vi.advanceTimersByTimeAsync(2_499);
      expect(refresh).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(refresh).toHaveBeenCalledTimes(1);

      // Holding 'connected' never re-arms: one join, one refresh.
      await vi.advanceTimersByTimeAsync(10_000);
      expect(refresh).toHaveBeenCalledTimes(1);
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('re-arms on a reconnect and follows a key change', async () => {
    vi.useFakeTimers();
    try {
      const refresh = vi.fn(async () => {});
      const [wire, setWire] = createSignal('waiting');
      const [key, setKey] = createSignal('board-1');
      const dispose = createRoot((d) => {
        refreshOnJoin(wire, key, refresh);
        return d;
      });

      setWire('connected');
      settle();
      await vi.advanceTimersByTimeAsync(2_600);
      expect(refresh).toHaveBeenCalledTimes(1);

      // The wire dies and comes back (each transition observed on its
      // own flush, as the live wire reports them): the window reopened.
      setWire('reconnecting');
      settle();
      setWire('connected');
      settle();
      await vi.advanceTimersByTimeAsync(2_600);
      expect(refresh).toHaveBeenCalledTimes(2);

      // A different board's join is a new edge for the new key.
      setKey('board-2');
      settle();
      await vi.advanceTimersByTimeAsync(2_600);
      expect(refresh).toHaveBeenCalledTimes(3);
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays quiet off the wire and cancels a pending refresh on dispose', () => {
    vi.useFakeTimers();
    try {
      const refresh = vi.fn(async () => {});
      const [wire, setWire] = createSignal('waiting');
      const dispose = createRoot((d) => {
        refreshOnJoin(wire, () => 'board-1', refresh);
        return d;
      });

      // A wire that never delivers a value stays silent.
      setWire('reconnecting');
      settle();
      vi.advanceTimersByTime(30_000);
      expect(refresh).not.toHaveBeenCalled();

      // The join armed a refresh; leaving the surface cancels it —
      // the engine of a closed board is never read again.
      setWire('connected');
      settle();
      vi.advanceTimersByTime(1_000);
      dispose();
      vi.advanceTimersByTime(10_000);
      expect(refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('swallows a refresh rejection: a dead refresh never breaks the surface', async () => {
    vi.useFakeTimers();
    try {
      const [wire, setWire] = createSignal('waiting');
      const dispose = createRoot((d) => {
        refreshOnJoin(
          wire,
          () => 'board-1',
          async () => {
            throw new Error('transport refused');
          },
        );
        return d;
      });
      setWire('connected');
      settle();
      await vi.advanceTimersByTimeAsync(2_600);
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
