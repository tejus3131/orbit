// useOffline's contract (card #255): it wraps the connectivity verdict
// (offline-state's tracker) as a reactive Solid read — a control that
// disables offline re-enables the frame the verdict flips back. The
// verdict source is mocked so the test drives the transitions directly.
import { describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';

const state = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let verdict: 'online' | 'degraded' | 'offline' = 'online';
  return {
    listeners,
    set(next: 'online' | 'degraded' | 'offline') {
      verdict = next;
      for (const listener of listeners) listener();
    },
    get: () => verdict,
  };
});

vi.mock('./offline-state', () => ({
  connectivity: () => state.get(),
  onConnectivityChange: (listener: () => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  },
}));

import { useConnectivity, useOffline } from './use-offline';

describe('useOffline', () => {
  it('tracks the verdict: online → offline → online re-enables', () => {
    createRoot((dispose) => {
      const offline = useOffline();
      const connectivity = useConnectivity();
      expect(offline()).toBe(false);
      expect(connectivity()).toBe('online');

      state.set('offline');
      expect(offline()).toBe(true);
      expect(connectivity()).toBe('offline');

      state.set('online');
      expect(offline()).toBe(false);
      state.set('degraded');
      expect(offline()).toBe(false); // lie-fi is NOT the disable verdict
      dispose();
    });
  });

  it('unsubscribes on cleanup — no flip after the owner is gone', () => {
    createRoot((dispose) => {
      const offline = useOffline();
      expect(offline()).toBe(false);
      dispose();
    });
    state.set('offline');
    // Nothing throws: the listener was removed with the owner.
    expect(state.listeners.size).toBe(0);
    state.set('online');
  });
});
