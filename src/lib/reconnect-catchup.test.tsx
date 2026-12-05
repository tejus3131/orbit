// The reconnect catch-up's contract (#150): on a wake (the connectivity
// flip landing online, the visibility flip), ask the server ONE revision
// question for the mounted surface's board. Equal cursor → instant-
// correct, zero fetches; a difference → exactly one snapshot fetch (the
// engine's existing refresh). The #126 zero-snapshot guarantee: the ask
// and the fetch are scoped to the mounted key only — a ws-B viewer's
// reconnect never asks about, or fetches, ws-A.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';

const ctl = vi.hoisted(() => {
  const connectivityListeners = new Set<() => void>();
  return {
    connectivityListeners,
    fireConnectivity: () => {
      for (const listener of connectivityListeners) listener();
    },
  };
});

vi.mock('./offline-state', () => {
  let online = true;
  return {
    connectivity: () => (online ? 'online' : 'offline'),
    onConnectivityChange: (listener: () => void) => {
      ctl.connectivityListeners.add(listener);
      return () => ctl.connectivityListeners.delete(listener);
    },
    __setOnline: (next: boolean) => {
      online = next;
    },
  };
});

import * as offlineState from './offline-state';
import { catchUpOnWake } from './reconnect-catchup';

const setOnline = (next: boolean) =>
  (offlineState as unknown as { __setOnline: (next: boolean) => void }).__setOnline(next);

/** The visibility flip, as the browser delivers it. */
const fireVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('catchUpOnWake', () => {
  beforeEach(() => {
    setOnline(true);
  });

  afterEach(() => {
    ctl.connectivityListeners.clear();
    vi.restoreAllMocks();
  });

  /** Mount one catch-up over injected doubles; returns the spies. The
   *  doubles model reality: the refresh lands the server's cursor, so a
   *  rerun after it finds the board fresh. */
  const mount = (options?: { revision?: number; server?: number | null }) => {
    const asks: string[] = [];
    const viewRevision = { at: options?.revision ?? 5 };
    const server = options?.server !== undefined ? options.server : 5;
    const refresh = vi.fn(async () => {
      viewRevision.at = server ?? viewRevision.at;
    });
    const serverRevision = vi.fn(async (key: string) => {
      asks.push(key);
      return server;
    });
    const dispose = createRoot((d) => {
      catchUpOnWake({
        key: () => 'board-ws-b',
        revision: () => viewRevision.at,
        serverRevision,
        refresh,
      });
      return d;
    });
    return { asks, refresh, serverRevision, dispose };
  };

  it('a stale revision catches up on the reconnect wake — one ask, one fetch', async () => {
    const { serverRevision, refresh, dispose } = mount({ revision: 2, server: 5 });

    ctl.fireConnectivity();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(serverRevision).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('a fresh revision fetches nothing — the common case is one cursor query', async () => {
    const { refresh, dispose } = mount({ revision: 5, server: 5 });

    ctl.fireConnectivity();
    fireVisibility('visible');
    await Promise.resolve();
    await Promise.resolve();
    expect(refresh).not.toHaveBeenCalled();
    dispose();
  });

  it('the visibility flip catches up too — a tab that slept through writes', async () => {
    const { refresh, dispose } = mount({ revision: 2, server: 7 });

    fireVisibility('visible');
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    dispose();
  });

  it('a hidden tab stays quiet', async () => {
    const { serverRevision, refresh, dispose } = mount({ revision: 2, server: 7 });

    fireVisibility('hidden');
    await Promise.resolve();
    await Promise.resolve();
    expect(serverRevision).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    dispose();
  });

  it('stays offline-quiet: no network ask while the verdict is not online', async () => {
    const { serverRevision, refresh, dispose } = mount({ revision: 2, server: 7 });

    setOnline(false);
    ctl.fireConnectivity();
    fireVisibility('visible');
    await Promise.resolve();
    await Promise.resolve();
    expect(serverRevision).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    dispose();
  });

  it('a null answer (the cursor row hidden — access revoked) fetches nothing', async () => {
    const { refresh, dispose } = mount({ revision: 2, server: null });

    ctl.fireConnectivity();
    await Promise.resolve();
    await Promise.resolve();
    expect(refresh).not.toHaveBeenCalled();
    dispose();
  });

  it('concurrent wakes coalesce into at most two asks (one in flight, one rerun)', async () => {
    const { refresh, serverRevision, dispose } = mount({ revision: 2, server: 5 });

    ctl.fireConnectivity();
    fireVisibility('visible');
    fireVisibility('hidden');
    fireVisibility('visible');
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    // The first ask rode the first wake; the rest coalesced into ONE
    // rerun — never one query per event. The rerun's ask finds the
    // cursor already landed (the doubles model the refresh), so it
    // fetches nothing more.
    expect(serverRevision).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('a failed ask never breaks the surface — the poll backstop owns it', async () => {
    const refresh = vi.fn(async () => {});
    const dispose = createRoot((d) => {
      catchUpOnWake({
        key: () => 'board-ws-b',
        revision: () => 2,
        serverRevision: async () => {
          throw new Error('transport refused');
        },
        refresh,
      });
      return d;
    });

    ctl.fireConnectivity();
    await Promise.resolve();
    await Promise.resolve();
    expect(refresh).not.toHaveBeenCalled();
    dispose();
  });

  // #126 — the zero-snapshot guarantee, pinned at the catch-up's seam:
  // a ws-B viewer's reconnect asks about and fetches ONLY the mounted
  // board. No other board id ever enters the ask; the fetch is the
  // injected refresh for that same board, never a workspace-wide or
  // foreign-board snapshot.
  it('the scoped viewer asks about their board only — never another workspace', async () => {
    const { asks, refresh, dispose } = mount({ revision: 2, server: 5 });

    ctl.fireConnectivity();
    fireVisibility('visible');
    fireVisibility('hidden');
    fireVisibility('visible');
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(asks.every((key) => key === 'board-ws-b')).toBe(true);
    dispose();
  });
});
