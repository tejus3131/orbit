// The client half of push sign-out (#273): naming this browser's
// subscription for the sign-out form, and dropping it locally. jsdom
// ships no serviceWorker — the stubs here pin the working paths and the
// guarded no-ops (no worker, no subscription, a throwing API).
import { afterEach, describe, expect, it, vi } from 'vitest';

import { currentPushEndpoint, releaseLocalPushSubscription } from './push-release';

function stubWorker(serviceWorker: unknown): void {
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: serviceWorker });
}

function workerFor(sub: { endpoint: string; unsubscribe: () => Promise<boolean> } | null) {
  return {
    getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }),
  };
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('currentPushEndpoint', () => {
  it('names the browser subscription endpoint', async () => {
    stubWorker(
      workerFor({ endpoint: 'https://push.example.test/ep', unsubscribe: async () => true }),
    );
    await expect(currentPushEndpoint()).resolves.toBe('https://push.example.test/ep');
  });

  it('answers empty without a subscription', async () => {
    stubWorker(workerFor(null));
    await expect(currentPushEndpoint()).resolves.toBe('');
  });

  it('answers empty without a service worker', async () => {
    // jsdom ships no serviceWorker — the guard path, not a stub.
    await expect(currentPushEndpoint()).resolves.toBe('');
  });
});

describe('releaseLocalPushSubscription', () => {
  it('unsubscribes the browser subscription', async () => {
    const unsubscribe = vi.fn(async () => true);
    stubWorker(workerFor({ endpoint: 'https://push.example.test/ep', unsubscribe }));
    await releaseLocalPushSubscription();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it('does nothing when no subscription is held', async () => {
    stubWorker(workerFor(null));
    await expect(releaseLocalPushSubscription()).resolves.toBeUndefined();
  });

  it('survives a service-worker API that throws', async () => {
    stubWorker({
      getRegistration: () => Promise.reject(new Error('storage gone')),
    });
    await expect(releaseLocalPushSubscription()).resolves.toBeUndefined();
  });
});
