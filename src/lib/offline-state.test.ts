// The connectivity tracker's contract (card #147), driven with fake
// signals and fake timers — the acceptance criteria as tests:
//   1. lie-fi (browser says online, socket dead, requests hang) lands
//      on `degraded` within 5 s;
//   2. a healthy realtime socket means ZERO heartbeat traffic.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CONNECTIVITY_POLL_MS,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
  createConnectivityTracker,
  type ConnectivityInputs,
} from './offline-state';

/** A probe whose fate the test controls per call. */
function makeProbe() {
  const probe = vi.fn(() => new Promise<boolean>(() => {}));
  return probe;
}

function tracker(overrides: Partial<ConnectivityInputs>) {
  const inputs: ConnectivityInputs = {
    browserOnline: () => true,
    socketState: () => 'open',
    probe: () => Promise.resolve(true),
    ...overrides,
  };
  return createConnectivityTracker(inputs);
}

describe('createConnectivityTracker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts online when the browser claims online, offline when not', () => {
    expect(tracker({}).status()).toBe('online');
    expect(tracker({ browserOnline: () => false }).status()).toBe('offline');
  });

  it('a healthy socket means zero heartbeat traffic (acceptance 2)', () => {
    const probe = vi.fn(async () => true);
    const machine = tracker({ probe });
    // A minute of healthy realtime: the poll ticks, nothing probes.
    for (let elapsed = 0; elapsed <= 60_000; elapsed += CONNECTIVITY_POLL_MS) {
      machine.tick();
      vi.advanceTimersByTime(CONNECTIVITY_POLL_MS);
    }
    expect(probe).not.toHaveBeenCalled();
    expect(machine.status()).toBe('online');
  });

  it('browser offline flips the verdict at once, without a probe', () => {
    const probe = vi.fn(async () => true);
    const machine = tracker({ browserOnline: () => false, probe });
    machine.tick();
    expect(machine.status()).toBe('offline');
    expect(probe).not.toHaveBeenCalled();
  });

  it('lie-fi: degraded within 5 s of the signals disagreeing (acceptance 1)', async () => {
    // The browser still claims online; the socket is dead; the probe
    // hangs and dies on its 3 s budget (the real heartbeat's abort).
    const probe = makeProbe();
    probe.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          setTimeout(() => resolve(false), HEARTBEAT_TIMEOUT_MS);
        }),
    );
    const machine = tracker({ socketState: () => 'closed', probe });

    const start = Date.now();
    vi.advanceTimersByTime(CONNECTIVITY_POLL_MS); // the poll reads the signals
    machine.tick(); // disagreement → one probe leaves
    expect(machine.status()).toBe('online'); // still hoping — the probe hangs

    await vi.advanceTimersByTimeAsync(HEARTBEAT_TIMEOUT_MS); // the probe aborts
    expect(machine.status()).toBe('degraded');

    // The acceptance window: poll cadence + probe budget ≤ 5 s.
    expect(Date.now() - start).toBeLessThanOrEqual(5_000);
    expect(HEARTBEAT_TIMEOUT_MS + CONNECTIVITY_POLL_MS).toBeLessThanOrEqual(5_000);
  });

  it('keeps probing after a failure and recovers to online', async () => {
    const probe = makeProbe();
    let socket: 'closed' | null = 'closed';
    const machine = tracker({ socketState: () => socket, probe });

    // The disagreement (browser online, socket dead) starts the probe;
    // it fails. Then the page's last channel leaves — socket null — and
    // the "after a failure" arm is the only thing that can notice recovery.
    probe.mockImplementationOnce(async () => false);
    machine.tick();
    await vi.advanceTimersByTimeAsync(0);
    expect(machine.status()).toBe('degraded');

    socket = null;
    // Still degraded on the next ticks — but rate-limited: the next
    // probe only after HEARTBEAT_INTERVAL_MS.
    machine.tick();
    await vi.advanceTimersByTimeAsync(0);
    expect(probe).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    probe.mockImplementationOnce(async () => true);
    machine.tick();
    await vi.advanceTimersByTimeAsync(0);
    expect(machine.status()).toBe('online');
  });

  it('probes at most once per interval while a disagreement persists', () => {
    const probe = makeProbe(); // every probe hangs forever
    const machine = tracker({ socketState: () => 'closed', probe });
    for (let i = 0; i < 12; i++) {
      machine.tick();
      vi.advanceTimersByTime(250);
    }
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('does not probe a first join in progress (page-load connecting)', () => {
    const probe = vi.fn(async () => false);
    const machine = tracker({ socketState: () => 'connecting', probe });
    machine.tick();
    expect(probe).not.toHaveBeenCalled();
    expect(machine.status()).toBe('online');
  });

  it('probes a reconnecting socket that was previously healthy', async () => {
    const probe = vi.fn(async () => true);
    let socket: 'open' | 'connecting' = 'open';
    const machine = tracker({ socketState: () => socket, probe });

    machine.tick(); // healthy — remembered
    expect(probe).not.toHaveBeenCalled();

    socket = 'connecting'; // the wire dropped, the browser didn't
    machine.tick();
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(machine.status()).toBe('online'); // the probe confirmed the network
  });

  it.each([
    ['nothing is subscribed', null],
    ['the first join is still connecting', 'connecting'],
  ] as const)('leaves "offline" once the network returns and %s', async (_, socket) => {
    let browser = false;
    const probe = vi.fn(async () => true);
    const machine = tracker({ browserOnline: () => browser, socketState: () => socket, probe });
    machine.tick();
    expect(machine.status()).toBe('offline');

    browser = true;
    machine.tick();
    await vi.advanceTimersByTimeAsync(0);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(machine.status()).toBe('online');
  });

  it('notifies subscribers only on transitions', async () => {
    const probe = vi.fn(async () => false);
    const machine = tracker({ socketState: () => 'closed', probe });
    const seen: string[] = [];
    const off = machine.onChange(() => seen.push(machine.status()));

    machine.tick(); // probe starts
    await vi.advanceTimersByTimeAsync(0);
    machine.tick(); // no change — still degraded
    expect(seen).toEqual(['degraded']);

    off();
    expect(off()).toBe(false); // idempotent unsubscribe
  });
});
