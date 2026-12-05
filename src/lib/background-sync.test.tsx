// The Background Sync half of the drain (#145): feature detection, the
// one tag, and the best-effort contract — an unsupported browser, a
// missing worker and a refused registration all degrade to the
// page-side wakes, never to a crash.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OUTBOX_SYNC_TAG, backgroundSyncSupported, registerOutboxSync } from './background-sync';

const sw = vi.hoisted(() => {
  const sync = { register: vi.fn(async () => {}) };
  const registration = { sync };
  return {
    sync,
    registration,
    install() {
      Object.defineProperty(window, 'SyncManager', { value: class {}, configurable: true });
      Object.defineProperty(navigator, 'serviceWorker', {
        value: { ready: Promise.resolve(registration) },
        configurable: true,
      });
    },
  };
});

afterEach(() => {
  // Remove the test doubles so another suite's reads stay honest.
  delete (window as { SyncManager?: unknown }).SyncManager;
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  vi.restoreAllMocks();
});

describe('backgroundSyncSupported', () => {
  it('is false without a SyncManager (Safari, Firefox) — the page wakes stay the whole story', () => {
    expect(backgroundSyncSupported()).toBe(false);
  });

  it('is true once the browser exposes SyncManager', () => {
    sw.install();
    expect(backgroundSyncSupported()).toBe(true);
  });
});

describe('registerOutboxSync', () => {
  it('registers the one tag on the ready registration', async () => {
    sw.install();
    await registerOutboxSync();
    expect(sw.sync.register).toHaveBeenCalledExactlyOnceWith(OUTBOX_SYNC_TAG);
  });

  it('never touches a worker on an unsupported browser', async () => {
    await registerOutboxSync();
    expect(sw.sync.register).not.toHaveBeenCalled();
  });

  it('swallows a refused registration — the drainer wakes stay', async () => {
    sw.install();
    sw.sync.register.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    await expect(registerOutboxSync()).resolves.toBeUndefined();
  });

  it('swallows a worker that never becomes ready', async () => {
    Object.defineProperty(window, 'SyncManager', { value: class {}, configurable: true });
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { ready: Promise.reject(new Error('no worker')) },
      configurable: true,
    });
    await expect(registerOutboxSync()).resolves.toBeUndefined();
  });
});
