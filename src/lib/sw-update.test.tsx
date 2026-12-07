// The stale-bundle contract (card #296): an already-open tab on the
// previous bundle must not break silently after a deploy retires the
// server entry points it still calls. The prompt is the "Update ready"
// state this module exposes (the chip reads it); the poll is what finds
// the new worker for a tab that never navigates.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event?: unknown) => void;

function fakeWorkerEnv() {
  const containerListeners = new Map<string, Listener[]>();
  const registrationListeners = new Map<string, Listener[]>();
  const waitingMessages: unknown[] = [];
  const registration = {
    waiting: null as null | { postMessage: (m: unknown) => void },
    installing: null as null | {
      state: string;
      addEventListener: (type: string, l: Listener) => void;
    },
    update: vi.fn(async () => {}),
    addEventListener: (type: string, l: Listener) => {
      registrationListeners.set(type, [...(registrationListeners.get(type) ?? []), l]);
    },
  };
  const container = {
    controller: {},
    getRegistration: async () => registration,
    addEventListener: (type: string, l: Listener) => {
      containerListeners.set(type, [...(containerListeners.get(type) ?? []), l]);
    },
    register: async () => registration,
  };
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
  return {
    registration,
    waitingMessages,
    fire: (type: string) => containerListeners.get(type)?.forEach((l) => l()),
    /** A newer worker installs while this tab is governed by the old one. */
    installUpdate: () => {
      const stateListeners: Listener[] = [];
      const installing = {
        state: 'installing',
        addEventListener: (_type: string, l: Listener) => stateListeners.push(l),
      };
      registration.installing = installing;
      registrationListeners.get('updatefound')?.forEach((l) => l());
      installing.state = 'installed';
      registration.waiting = { postMessage: (m) => waitingMessages.push(m) };
      stateListeners.forEach((l) => l());
    },
  };
}

describe('sw update: the prompt and the poll for a tab on the previous bundle', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a newer worker installing behind an open tab raises the update prompt; applying messages the waiting worker', async () => {
    const env = fakeWorkerEnv();
    const sw = await import('./sw-update');
    const seen: boolean[] = [];
    sw.onSwUpdate((state) => seen.push(state.waiting));
    sw.wireSwUpdates();
    await vi.advanceTimersByTimeAsync(0);

    expect(sw.swUpdateState().waiting).toBe(false);
    env.installUpdate();
    expect(sw.swUpdateState().waiting).toBe(true);
    expect(seen).toContain(true);

    sw.applySwUpdate();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.waitingMessages).toEqual([{ type: 'orbit-skip-waiting' }]);
  });

  it('an idle tab finds the new worker by itself: a timed poll and a return-to-tab both check', async () => {
    const env = fakeWorkerEnv();
    const sw = await import('./sw-update');
    sw.wireSwUpdates();
    await vi.advanceTimersByTimeAsync(0);
    env.registration.update.mockClear();

    await vi.advanceTimersByTimeAsync(sw.UPDATE_POLL_MS);
    expect(env.registration.update).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    // (at least one more: listeners wired by earlier tests' module
    // instances share this document and also answer the event)
    expect(env.registration.update.mock.calls.length).toBeGreaterThan(1);
  });

  it('the new worker taking control reloads this tab once per version', async () => {
    const env = fakeWorkerEnv();
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ text: async () => 'v2\n' })),
    );
    sessionStorage.clear();
    const sw = await import('./sw-update');
    sw.wireSwUpdates();
    await vi.advanceTimersByTimeAsync(0);

    env.fire('controllerchange');
    await vi.advanceTimersByTimeAsync(0);
    env.fire('controllerchange');
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
