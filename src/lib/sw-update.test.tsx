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
    await vi.advanceTimersByTimeAsync(0);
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
    let version = 'v1\n';
    vi.stubGlobal('location', { ...window.location, reload });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, text: async () => version })),
    );
    sessionStorage.clear();
    const sw = await import('./sw-update');
    sw.wireSwUpdates();
    await vi.advanceTimersByTimeAsync(0);

    version = 'v2\n';
    sw.applySwUpdate();
    env.fire('controllerchange');
    await vi.advanceTimersByTimeAsync(0);
    env.fire('controllerchange');
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  /** A wired tab whose page came from v1 while the server moves to v2. */
  async function tabOnOldBuild() {
    const env = fakeWorkerEnv();
    const server = { version: 'v1' };
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, pathname: '/home', reload });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, text: async () => server.version })),
    );
    sessionStorage.clear();
    document.body.innerHTML = '';
    const sw = await import('./sw-update');
    sw.wireSwUpdates();
    await vi.advanceTimersByTimeAsync(0);
    const release = async () => {
      server.version = 'v2';
      env.installUpdate();
      await vi.advanceTimersByTimeAsync(0);
    };
    return { env, reload, sw, server, release };
  }

  it('the next navigation applies a waiting update without a click', async () => {
    const { env, reload, sw, release } = await tabOnOldBuild();
    await release();
    expect(env.waitingMessages).toEqual([]);

    sw.swNavigated('/b/1');
    await vi.advanceTimersByTimeAsync(0);
    expect(env.waitingMessages).toEqual([{ type: 'orbit-skip-waiting' }]);
    env.fire('controllerchange');
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['typed text', '<textarea></textarea>'],
    ['an open dialog', '<dialog open></dialog>'],
  ])('never applies by itself over %s', async (_name, html) => {
    const { env, sw, release } = await tabOnOldBuild();
    await release();
    document.body.innerHTML = html;
    const field = document.querySelector('textarea');
    if (field) field.value = 'half a sentence';
    sw.swNavigated('/b/1');
    await vi.advanceTimersByTimeAsync(0);
    expect(env.waitingMessages).toEqual([]);
  });

  it('never applies by itself while an edit is in flight', async () => {
    const { env, sw, release } = await tabOnOldBuild();
    await release();
    sw.swOutboxChanged(1);
    sw.swNavigated('/b/1');
    await vi.advanceTimersByTimeAsync(0);
    expect(env.waitingMessages).toEqual([]);
  });

  it('another tab applying does not reload this one until it navigates', async () => {
    const { env, reload, sw, release } = await tabOnOldBuild();
    await release();
    env.fire('controllerchange');
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).not.toHaveBeenCalled();
    expect(sw.swUpdateState().waiting).toBe(true);

    sw.swNavigated('/b/1');
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a page loaded from the new build hands over with no prompt and no reload', async () => {
    const { env, reload, sw } = await tabOnOldBuild();
    env.installUpdate(); // the server still says v1: this page is current
    await vi.advanceTimersByTimeAsync(0);
    expect(env.waitingMessages).toEqual([{ type: 'orbit-skip-waiting' }]);
    env.fire('controllerchange');
    await vi.advanceTimersByTimeAsync(0);
    expect(sw.swUpdateState().waiting).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('a chunk the server no longer has reloads once; one it still has does not', async () => {
    const { reload, sw, server } = await tabOnOldBuild();
    const stop = sw.watchMissingChunks();
    window.dispatchEvent(new Event('vite:preloadError'));
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).not.toHaveBeenCalled();

    server.version = 'v2';
    window.dispatchEvent(new Event('vite:preloadError'));
    window.dispatchEvent(new Event('vite:preloadError'));
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });

  it('a failed page takes the update as soon as it is ready', async () => {
    const { env, sw, release } = await tabOnOldBuild();
    sw.swPageFailed();
    await release();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.waitingMessages).toEqual([{ type: 'orbit-skip-waiting' }]);
  });
});
