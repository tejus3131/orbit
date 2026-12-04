// The offline predownload (#259): while online and signed in, quietly
// save ahead of time what offline use needs — every workspace's screens
// bundle (members, teams, tags, settings), the boards list, the inbox,
// the 20 most recently updated boards the user can open, and the
// profile page's own reads (connections, status — #261). Every
// write goes through the exact keys and shapes the open paths read —
// cache.ts's `ws-detail:<id>`, `boards`, `board:<id>`, the bell's
// `inbox` — so a pre-downloaded screen opens through the existing code;
// this module has no second path of its own. The identity and workspace
// reads go through their own `offlineQuery` wraps, whose saving side
// effect fills the saved copies (#254) with no help from here.
//
// The budget (docs/product/features/offline-and-pwa.md): never delays
// interaction (idle after load, one request at a time), stops when the
// connectivity verdict goes offline, a hidden tab waits, saveData skips
// the whole run, and it does not repeat on every page load — a per-user
// marker in the user-scoped cache, hours apart. The marker lives in
// the cache (not localStorage) on purpose: sign-out clears the cache
// with the data, so a quick sign-out and back in re-downloads instead
// of leaving a stale throttle over an empty cache. All IO is injected
// through PredownloadEnv so the scheduling and limits are testable plain.
import { isServer } from '@solidjs/web';

import type { MeProfile } from './auth';
import type { BoardsSnapshot, BoardSnapshot, BoardSummary } from './boards';
import { cacheGet, cachePut } from './cache';
import { connectivity, type Connectivity } from './offline-state';
import type { NotificationRow } from './notifications';
import type { MyStatus } from './status';
import type { ApiTokenSummary } from './tokens';
import type { MyWorkspace, WorkspaceDetail } from './workspaces';

/** How often one user's predownload re-runs: a quiet background job
 *  never repeats on every page load — hours apart, not minutes. */
export const RUN_EVERY_MS = 6 * 60 * 60 * 1000;

/** How many boards the predownload saves: the most recently updated
 *  ones, capped so the run stays bounded on a large account. */
export const MAX_BOARDS = 20;

/** The per-user throttle marker: when this user's predownload last
 *  started. User-scoped by construction — the cache is keyed by the
 *  signed-in user, and sign-out clears it with everything else. */
const MARKER_KEY = 'predownload:last-run';

/** Pure: is a run due, given the recorded last start and now? */
export function withinWindow(lastRanAt: number, now: number): boolean {
  return now - lastRanAt >= RUN_EVERY_MS;
}

/** Everything the run touches, injected — the tests drive it without a
 *  browser; the browser env below is the only real implementation. */
export interface PredownloadEnv {
  now(): number;
  connectivity(): Connectivity;
  hidden(): boolean;
  saveData(): boolean;
  /** Resolves once the tab is visible (immediately when it already is). */
  waitVisible(): Promise<void>;
  me(): Promise<MeProfile | null>;
  workspaces(): Promise<MyWorkspace[]>;
  workspaceDetail(workspaceId: string): Promise<WorkspaceDetail | null>;
  boardsSnapshot(): Promise<BoardsSnapshot>;
  boardSnapshot(boardId: string): Promise<BoardSnapshot>;
  inbox(): Promise<NotificationRow[]>;
  /** The profile page's own reads (#261): the connections list and the
   *  status (work hours) — both offline-wrapped, so like `me` they save
   *  their own answers under the keys /profile reads. */
  myTokens(): Promise<ApiTokenSummary[]>;
  myStatus(): Promise<MyStatus>;
  /** The cache write the open paths read (cache.ts's cachePut). */
  save(key: string, value: unknown): void;
  /** The throttle marker, from the same user-scoped store. */
  lastRanAt(): Promise<number>;
  markRan(at: number): void;
}

/** The boards worth saving: the `limit` most recently updated. The
 *  snapshot is newest-first already; the sort is defensive. */
export function recentBoards(
  boards: Array<Pick<BoardSummary, 'id' | 'updated_at'>>,
  limit = MAX_BOARDS,
): string[] {
  return boards
    .slice()
    .sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at))
    .slice(0, limit)
    .map((board) => board.id);
}

/**
 * One user's predownload: sequential, best-effort, stoppable. `stop()`
 * is the account-switch brake — the run checks it before every fetch
 * AND every write, so a user change mid-run never lands the previous
 * user's data in the new scope. Resolves when the run finishes (or
 * stops); nothing is thrown.
 */
export function runPredownload(
  env: PredownloadEnv,
  userId: string,
): {
  stop(): void;
  done: Promise<void>;
} {
  let stopped = false;
  let releaseStop: () => void = () => undefined;
  // Unparks a hidden-tab wait when stop() fires.
  const stoppedSignal = new Promise<void>((resolve) => {
    releaseStop = resolve;
  });
  const stop = () => {
    stopped = true;
    releaseStop();
  };
  // Checked between every step: before each fetch, each hidden-tab
  // wait and each write. saveData turning on mid-run stops it too.
  const gate = () => !stopped && !env.saveData() && env.connectivity() !== 'offline';

  const done = (async () => {
    if (!userId) return;
    // The start gate: a restrained connection or an offline verdict
    // means no run at all. (The marker read below is async; gate again
    // after it.)
    if (!gate()) return;
    const startedAt = env.now();
    const lastRanAt = await env.lastRanAt();
    if (!gate()) return;
    if (!withinWindow(lastRanAt, startedAt)) return;

    /** One step: wait for a visible tab, fetch once, swallow failures —
     *  one failed read never stops the rest of the run. */
    const step = async <T>(fetch: () => Promise<T>): Promise<T | null> => {
      while (gate()) {
        if (!env.hidden()) {
          try {
            return await fetch();
          } catch {
            return null;
          }
        }
        // A hidden tab can wait — resume on visibility or stop.
        await Promise.race([env.waitVisible(), stoppedSignal]);
      }
      return null;
    };

    // The profile: the wrapped identity read saves its own answer.
    await step(() => env.me());

    // The profile page's other reads (#261) — the same wrapped queries
    // /profile paints from, so the page opens from saved data on a
    // device that never visited it. The connections list carries no
    // token material (tokens.ts projects the summary fields only), so
    // nothing sensitive lands on the device.
    await step(() => env.myTokens());
    await step(() => env.myStatus());

    // Every workspace's screens bundle — the same `ws-detail:<id>` seed
    // the members, team, tag and settings pages paint from.
    const spaces = (await step(() => env.workspaces())) ?? [];
    for (const space of spaces) {
      const detail = await step(() => env.workspaceDetail(space.id));
      if (detail !== null && gate()) env.save(`ws-detail:${space.id}`, detail);
    }

    // The boards list — the dashboard's own seed.
    const boards = await step(() => env.boardsSnapshot());
    if (boards && gate()) env.save('boards', boards);

    // The boards themselves, newest first — the route's `board:<id>`
    // seed. A denied board saves nothing (never cache the invisible).
    for (const id of boards ? recentBoards(boards.boards) : []) {
      const snapshot = await step(() => env.boardSnapshot(id));
      if (snapshot && !snapshot.denied && gate()) env.save(`board:${id}`, snapshot);
    }

    // The inbox — the bell's saved list.
    const inbox = await step(() => env.inbox());
    if (inbox && gate()) env.save('inbox', inbox);

    // Recorded only when the run got to the end: one the connection (or a
    // closed tab) cut short starts again on the next load.
    if (gate()) env.markRan(startedAt);
  })();

  return { stop, done };
}

/**
 * Schedule one user's predownload: browser-only, at bounded idle after
 * load (prefetch.ts's contract — a busy tab defers, never forever).
 * Returns the stop handle the mount owns; it cancels the idle wait too.
 */
export function schedulePredownload(userId: string): () => void {
  if (isServer || !userId) return () => undefined;
  let cancelled = false;
  let run: { stop(): void } | null = null;
  const cancelIdle = idle(() => {
    if (cancelled) return;
    run = runPredownload(browserEnv(), userId);
  });
  return () => {
    cancelled = true;
    cancelIdle();
    run?.stop();
  };
}

/** Bounded idle: within 2 s even on a busy tab; Safari gets a timer. */
function idle(work: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(() => work(), { timeout: 2000 });
    return () => cancelIdleCallback(handle);
  }
  const timer = setTimeout(work, 300);
  return () => clearTimeout(timer);
}

/** navigator.connection.saveData: the user asked for restraint, and
 *  this is pure background traffic — skip the whole run. */
function saveDataConnection(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}

function browserEnv(): PredownloadEnv {
  return {
    now: () => Date.now(),
    connectivity,
    hidden: () => document.hidden,
    saveData: saveDataConnection,
    waitVisible: () =>
      new Promise<void>((resolve) => {
        if (!document.hidden) return resolve();
        document.addEventListener(
          'visibilitychange',
          () => {
            if (!document.hidden) resolve();
          },
          { once: true },
        );
      }),
    // The server reads load lazily, off the critical module graph —
    // the same discipline prefetch.ts keeps.
    me: async () => (await import('./auth')).getMe(),
    workspaces: async () => (await import('./workspaces')).getMyWorkspaces(),
    workspaceDetail: async (workspaceId) =>
      (await import('./workspaces')).getWorkspaceSnapshot(workspaceId),
    boardsSnapshot: async () => (await import('./boards')).getBoardsSnapshot(),
    boardSnapshot: async (boardId) => (await import('./boards')).getBoardSnapshot(boardId),
    inbox: async () => (await import('./notifications')).getMyInbox(),
    myTokens: async () => (await import('./tokens')).getMyTokens(),
    myStatus: async () => (await import('./status')).getMyStatus(),
    save: cachePut,
    lastRanAt: async () => {
      const saved = await cacheGet<{ at: number }>(MARKER_KEY);
      return saved?.at ?? 0;
    },
    markRan: (at) => cachePut(MARKER_KEY, { at }),
  };
}
