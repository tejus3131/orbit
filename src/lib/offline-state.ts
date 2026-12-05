// The offline UX layer's shared state (docs/product/plans/pwa-seo-brand-plan.md, phase 6
// deliverable 4): the app-wide connection banner and the per-board
// last-synced watermark both read from here.
//
// Two sources of truth, deliberately separate:
//   * connectivity — the app-wide online / degraded / offline verdict
//     (card #147). navigator.onLine alone lies on captive portals and
//     dead Wi-Fi ("lie-fi"): the browser still says online while every
//     request hangs. The verdict combines three signals — the browser's
//     online/offline events, the realtime socket's state (a live socket
//     is proof the server is reachable), and a lightweight heartbeat
//     (HEAD /api/health, 3 s timeout) that runs ONLY when the other two
//     disagree, or after a probe has failed. A healthy socket means zero
//     heartbeat traffic.
//   * sync — the engine's own status + the durable revision it last
//     merged (the watermark is per-board, from the snapshot's revision
//     cursor; a board that never opened has no watermark)
//
// Neither blocks editing: the banner is a passive chip, the watermark a
// passive timestamp. The outbox makes offline edits safe — the UI says
// so, it never says "you can't".
import { isServer } from '@solidjs/web';

import { browserClient } from './supabase-client';

// ── connectivity (card #147) ──────────────────────────────────────────────

/** The app-wide verdict the banner shows. `degraded` is lie-fi caught:
 * the browser claims online but the origin is unreachable. */
export type Connectivity = 'online' | 'degraded' | 'offline';

/** The realtime socket as the tracker reads it. `null` means no
 * evidence: no client, or nothing is subscribed on this page. */
export type SocketState = 'open' | 'connecting' | 'closed' | null;

/** The heartbeat's probe budget (card #147): 3 s until a probe counts
 * as failed — long enough for a slow hop, short enough that lie-fi
 * lands on `degraded` within the 5 s acceptance window. */
export const HEARTBEAT_TIMEOUT_MS = 3_000;

/** At most one probe per 3 s while a disagreement persists. */
export const HEARTBEAT_INTERVAL_MS = 3_000;

/** How often the signals are re-read. Local reads only — it is not
 * network traffic (the traffic rule lives in the tracker below). */
export const CONNECTIVITY_POLL_MS = 1_000;

export interface ConnectivityInputs {
  /** The browser's own online/offline verdict (device-level). */
  browserOnline(): boolean;
  /** The realtime socket's state, or null when nothing is subscribed. */
  socketState(): SocketState;
  /** One heartbeat: resolves true when /api/health answered in time. */
  probe(): Promise<boolean>;
}

/** The connectivity state machine, kept separate from its wiring so
 * tests can drive it with fake signals and timers (offline-state.test.ts).
 * Its one traffic rule: probe only when the browser and the socket
 * disagree, or after a probe has failed — never while the socket is
 * healthy. */
export function createConnectivityTracker(inputs: ConnectivityInputs) {
  let status: Connectivity = inputs.browserOnline() ? 'online' : 'offline';
  // Has the socket ever been open on this page? Before that, a
  // connecting socket is a first join in progress, not evidence of a
  // network problem — probing on every page open would be pure traffic.
  let socketEverOpen = false;
  let probing = false;
  let lastProbeAt = 0;
  const listeners = new Set<() => void>();

  function set(next: Connectivity): void {
    if (status === next) return;
    status = next;
    for (const listener of listeners) listener();
  }

  /** Re-read the signals and act. Wired to the browser's online/offline
   * events and the poll — a tick itself never touches the network. */
  function tick(): void {
    if (!inputs.browserOnline()) {
      set('offline');
      return;
    }
    const socket = inputs.socketState();
    if (socket === 'open') {
      socketEverOpen = true;
      set('online');
      return;
    }
    if (socket === null) {
      // Nothing is subscribed here: only a prior failure — offline or
      // degraded — keeps the heartbeat going (the "after a failure" arm).
      // Without it a page with no channels would stay "offline" for good.
      if (status !== 'online') void maybeProbe();
      return;
    }
    // The browser says online but the socket cannot vouch for it.
    if (!socketEverOpen && socket === 'connecting' && status === 'online') return;
    void maybeProbe();
  }

  async function maybeProbe(): Promise<void> {
    if (probing) return;
    if (Date.now() - lastProbeAt < HEARTBEAT_INTERVAL_MS) return;
    probing = true;
    lastProbeAt = Date.now();
    const ok = await inputs.probe();
    probing = false;
    // The browser may have flipped while the probe was in flight; it is
    // the stronger signal and wins.
    if (!inputs.browserOnline()) {
      set('offline');
      return;
    }
    set(ok ? 'online' : 'degraded');
  }

  return {
    status: () => status,
    tick,
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The realtime socket of the shared browser client — the second
 * signal. Only channels that exist count: an idle socket with no
 * subscriptions says nothing about the network. */
function realtimeSocketState(): SocketState {
  if (isServer) return null;
  const client = browserClient();
  if (!client || client.getChannels().length === 0) return null;
  const state = client.realtime.connectionState();
  if (state === 'open') return 'open';
  if (state === 'connecting') return 'connecting';
  return 'closed'; // 'closing' | 'closed'
}

/** One heartbeat: HEAD /api/health with the 3 s budget. The route is
 * public, no-store and does no database work (src/routes/api/health.ts),
 * so it answers exactly when this origin is reachable. */
async function heartbeat(): Promise<boolean> {
  try {
    const response = await fetch('/api/health', {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(HEARTBEAT_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    // A timeout or a network error is the signal, not a crash.
    return false;
  }
}

// ── browser online/offline events (the first signal) ─────────────────────

const browserListeners = new Set<() => void>();

let online = isServer ? true : navigator.onLine;

function setOnline(next: boolean): void {
  if (online === next) return;
  online = next;
  for (const listener of browserListeners) listener();
}

/** Reactive-ish read (a Solid signal wraps this in the UI). Device-level:
 * the browser's claim, which lie-fi contradicts — prefer connectivity(). */
export function isOnline(): boolean {
  return online;
}

/** Subscribe to the browser's online/offline events only (the first
 * signal, alone). For the combined verdict use onConnectivityChange. */
export function onBrowserOnlineChange(listener: () => void): () => void {
  browserListeners.add(listener);
  return () => browserListeners.delete(listener);
}

// ── the combined signal's wiring ──────────────────────────────────────────

const connectivityTracker = createConnectivityTracker({
  browserOnline: isOnline,
  socketState: realtimeSocketState,
  probe: heartbeat,
});

/** The combined app-wide connectivity verdict (card #147). */
export function connectivity(): Connectivity {
  return connectivityTracker.status();
}

export function onConnectivityChange(listener: () => void): () => void {
  return connectivityTracker.onChange(listener);
}

if (!isServer && typeof addEventListener === 'function') {
  // The browser flip ticks the tracker at once — it is the strongest of
  // the three signals; the poll below covers the socket and the probes.
  addEventListener('online', () => {
    setOnline(true);
    connectivityTracker.tick();
  });
  addEventListener('offline', () => {
    setOnline(false);
    connectivityTracker.tick();
  });
  // The socket's state and a probe's recovery are not events — the poll
  // re-reads them. Local reads only; a tick decides, it never probes on
  // its own.
  setInterval(connectivityTracker.tick, CONNECTIVITY_POLL_MS);
}

// ── per-board last-synced watermark ──────────────────────────────────────

/** boardId → { revision, at } — the last durable snapshot each open board
 *  merged. Written by the board route's engine effect; read by the
 *  watermark chip. Bounded by the open-board set (a handful of entries). */
const watermarks = new Map<string, { revision: number; at: number }>();

const watermarkListeners = new Set<(boardId: string) => void>();

/** The watermarks survive a reload (#149): offline is exactly when a
 *  reload happens, and the chip's "Synced HH:MM" must survive it. Only
 *  ids and timestamps go to disk — never board content — the same
 *  posture as the dashboard's `orb-recent-boards` list. */
const WATERMARKS_KEY = 'orb-board-watermarks';
const WATERMARKS_MAX = 20;

function loadWatermarks(): void {
  if (isServer) return;
  try {
    const raw = localStorage.getItem(WATERMARKS_KEY);
    if (!raw) return;
    const rows = JSON.parse(raw) as unknown;
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      const boardId = (row as { boardId?: unknown }).boardId;
      const revision = (row as { revision?: unknown }).revision;
      const at = (row as { at?: unknown }).at;
      if (
        typeof boardId === 'string' &&
        typeof revision === 'number' &&
        typeof at === 'number' &&
        !watermarks.has(boardId)
      ) {
        watermarks.set(boardId, { revision, at });
      }
    }
  } catch {
    // Blocked or corrupt storage — the chip just starts bare this
    // session and re-stamps on the board's next durable merge.
  }
}

function saveWatermarks(): void {
  if (isServer) return;
  try {
    // Oldest-first stable sort, then reversed: newest stamps first, and
    // among equal timestamps (a burst of opens in one ms) the LATER
    // insertion — the more recently opened board — wins the cap.
    const rows = [...watermarks.entries()]
      .sort(([, a], [, b]) => a.at - b.at)
      .reverse()
      .slice(0, WATERMARKS_MAX)
      .map(([boardId, wm]) => ({ boardId, ...wm }));
    localStorage.setItem(WATERMARKS_KEY, JSON.stringify(rows));
  } catch {
    // Blocked storage — the stamp just won't survive a reload.
  }
}

loadWatermarks();

export function markBoardSynced(boardId: string, revision: number): void {
  const prev = watermarks.get(boardId);
  // Same revision → same state; only a NEW revision is a sync event.
  if (prev && prev.revision >= revision) return;
  watermarks.set(boardId, { revision, at: Date.now() });
  saveWatermarks();
  for (const listener of watermarkListeners) listener(boardId);
}

/** The watermark for one board, or null when it never synced. */
export function boardWatermark(boardId: string): { revision: number; at: number } | null {
  return watermarks.get(boardId) ?? null;
}

export function onWatermarkChange(listener: (boardId: string) => void): () => void {
  watermarkListeners.add(listener);
  return () => watermarkListeners.delete(listener);
}
