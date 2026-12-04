// The predownload's scheduling and limits (#259): the run is driven
// through a fake PredownloadEnv with deferred fetches, so what's
// pinned here is the POLICY — the throttle window, the 20-board cap,
// one request at a time, the offline/saveData/hidden-tab budget, and
// the account-switch brake (a stop mid-run never lands a write). The
// browser env itself is wiring, not logic; the open paths that
// consume the writes are held by the e2e journey.
import { describe, expect, it, vi } from 'vitest';

import type { MeProfile } from './auth';
import type { BoardSnapshot, BoardSummary, BoardsSnapshot } from './boards';
import {
  MAX_BOARDS,
  RUN_EVERY_MS,
  recentBoards,
  runPredownload,
  withinWindow,
  type PredownloadEnv,
} from './offline-predownload';
import type { Connectivity } from './offline-state';
import type { NotificationRow } from './notifications';
import type { MyStatus } from './status';
import type { ApiTokenSummary } from './tokens';
import type { MyWorkspace, WorkspaceDetail } from './workspaces';

/** A fetch the test resolves (or rejects) when it chooses. */
interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Past the run window, so a never-run user (last run 0) is due.
const NOW = 1_000_000_000;

/** The fake env: every fetch parks on a Deferred, the flips (offline,
 *  hidden, saveData) are mutable, and every write is recorded. */
function harness(options: { lastRanAt?: number; online?: Connectivity } = {}) {
  const calls: string[] = [];
  const saved: Array<[string, unknown]> = [];
  const markers: number[] = [];
  const state: { online: Connectivity; hidden: boolean; saveData: boolean } = {
    online: options.online ?? 'online',
    hidden: false,
    saveData: false,
  };
  const pending = new Map<string, Deferred<unknown>>();
  const waitingVisible: Array<() => void> = [];

  const step = <T,>(name: string): Promise<T> => {
    calls.push(name);
    const gate = deferred<T>();
    pending.set(name, gate as Deferred<unknown>);
    return gate.promise;
  };

  const env: PredownloadEnv = {
    now: () => NOW,
    connectivity: () => state.online,
    hidden: () => state.hidden,
    saveData: () => state.saveData,
    waitVisible: () => {
      if (!state.hidden) return Promise.resolve();
      return new Promise<void>((up) => waitingVisible.push(up));
    },
    me: () => step<MeProfile | null>('me'),
    workspaces: () => step<MyWorkspace[]>('workspaces'),
    workspaceDetail: (id) => step<WorkspaceDetail | null>(`ws:${id}`),
    boardsSnapshot: () => step<BoardsSnapshot>('boards'),
    boardSnapshot: (id) => step<BoardSnapshot>(`board:${id}`),
    inbox: () => step<NotificationRow[]>('inbox'),
    myTokens: () => step<ApiTokenSummary[]>('my-tokens'),
    myStatus: () => step<MyStatus>('my-status'),
    save: (key, value) => saved.push([key, value]),
    lastRanAt: async () => options.lastRanAt ?? 0,
    markRan: (at) => markers.push(at),
  };

  return {
    env,
    calls,
    saved,
    markers,
    state,
    resolve: (name: string, value: unknown) => pending.get(name)?.resolve(value),
    reject: (name: string, error: unknown) => pending.get(name)?.reject(error),
    /** Flip the tab visible: unparks every hidden-tab wait. */
    show: () => {
      state.hidden = false;
      for (const up of waitingVisible.splice(0)) up();
    },
  };
}

const space = (id: string) => ({ id }) as MyWorkspace;
const detail = (id: string) => ({ workspace: { id } }) as unknown as WorkspaceDetail;
const board = (id: string, at: number) =>
  ({ id, updated_at: new Date(at).toISOString() }) as unknown as BoardSummary;
const snapshot = (denied = false) => ({ denied }) as unknown as BoardSnapshot;
const status = () => ({ workdays: [1, 2, 3, 4, 5] }) as unknown as MyStatus;

/** Drive one happy-path fetch: park on the next call, answer it. */
async function answer(h: ReturnType<typeof harness>, value: unknown): Promise<void> {
  const before = h.calls.length;
  await vi.waitFor(() => expect(h.calls.length).toBe(before + 1));
  h.resolve(h.calls[before], value);
}

describe('withinWindow (the per-user throttle)', () => {
  it('is due on a first run and once the window has passed', () => {
    expect(withinWindow(0, NOW)).toBe(true);
    expect(withinWindow(NOW - RUN_EVERY_MS, NOW)).toBe(true);
  });

  it('is not due inside the window', () => {
    expect(withinWindow(NOW - RUN_EVERY_MS + 1, NOW)).toBe(false);
    expect(withinWindow(NOW - 60_000, NOW)).toBe(false);
  });
});

describe('recentBoards (the cap)', () => {
  it('keeps the newest `limit` boards, newest first', () => {
    const boards = [board('old', 1), board('new', 90), board('mid', 30), board('newest', 100)];
    expect(recentBoards(boards, 3)).toEqual(['newest', 'new', 'mid']);
  });

  it('defaults to MAX_BOARDS and does not mutate its input', () => {
    const boards = Array.from({ length: MAX_BOARDS + 5 }, (_, i) => board(`b${i}`, i));
    const copy = boards.slice();
    const kept = recentBoards(boards);
    expect(kept).toHaveLength(MAX_BOARDS);
    expect(kept[0]).toBe(`b${MAX_BOARDS + 4}`);
    expect(kept[MAX_BOARDS - 1]).toBe(`b${5}`);
    expect(boards).toEqual(copy);
  });
});

describe('runPredownload', () => {
  it('saves every workspace bundle, the boards list, the newest boards, the inbox and the profile reads', async () => {
    const h = harness();
    const run = runPredownload(h.env, 'user-1');

    await answer(h, null); // me — the wrapped read saves its own answer
    await answer(h, []); // my-tokens — same (the profile page's read)
    await answer(h, status()); // my-status — same
    await answer(h, [space('w1'), space('w2')]);
    await answer(h, detail('w1'));
    await answer(h, detail('w2'));
    await answer(h, { boards: [board('b2', 200), board('b1', 100)], access: {} });
    await answer(h, snapshot());
    await answer(h, snapshot());
    await answer(h, []);
    await run.done;

    expect(h.markers).toEqual([NOW]);
    expect(h.calls).toEqual([
      'me',
      'my-tokens',
      'my-status',
      'workspaces',
      'ws:w1',
      'ws:w2',
      'boards',
      'board:b2',
      'board:b1',
      'inbox',
    ]);
    expect(h.saved.map(([key]) => key)).toEqual([
      'ws-detail:w1',
      'ws-detail:w2',
      'boards',
      'board:b2',
      'board:b1',
      'inbox',
    ]);
  });

  it('fetches one request at a time — nothing else is in flight while a step parks', async () => {
    const h = harness();
    const run = runPredownload(h.env, 'user-1');

    // `me` parks unresolved: no other fetch may have started.
    await vi.waitFor(() => expect(h.calls).toEqual(['me']));
    for (let i = 0; i < 25; i++) await Promise.resolve();
    expect(h.calls).toEqual(['me']);
    expect(h.saved).toEqual([]);

    h.resolve('me', null);
    await vi.waitFor(() => expect(h.calls).toEqual(['me', 'my-tokens']));
    h.resolve('my-tokens', []);
    await answer(h, status()); // my-status
    await answer(h, []); // workspaces
    await answer(h, { boards: [], access: {} });
    await answer(h, []); // inbox
    await run.done;
  });

  it('caps the run at the 20 most recently updated boards', async () => {
    const h = harness();
    const run = runPredownload(h.env, 'user-1');
    const boards = Array.from({ length: 25 }, (_, i) => board(`b${i}`, 1000 - i));

    await answer(h, null); // me
    await answer(h, []); // my-tokens
    await answer(h, status()); // my-status
    await answer(h, []); // workspaces
    await answer(h, { boards, access: {} }); // boards
    for (let i = 0; i < MAX_BOARDS; i++) await answer(h, snapshot());
    await answer(h, []); // inbox
    await run.done;

    expect(h.calls.filter((c) => c.startsWith('board:'))).toHaveLength(MAX_BOARDS);
    // b0 is the newest (1000) — the cap keeps it and drops b20..b24.
    expect(h.saved.some(([key]) => key === 'board:b0')).toBe(true);
    expect(h.saved.some(([key]) => key === 'board:b24')).toBe(false);
  });

  it('never saves a denied board, and the run continues past it', async () => {
    const h = harness();
    const run = runPredownload(h.env, 'user-1');

    await answer(h, null); // me
    await answer(h, []); // my-tokens
    await answer(h, status()); // my-status
    await answer(h, []); // workspaces
    await answer(h, { boards: [board('ok', 20), board('no', 10)], access: {} }); // boards
    await answer(h, snapshot(false)); // board:ok — saves
    await answer(h, snapshot(true)); // board:no — denied, saves nothing
    await answer(h, []); // inbox
    await run.done;

    expect(h.saved.map(([key]) => key)).toEqual(['boards', 'board:ok', 'inbox']);
  });

  it('a failed read is swallowed — the run keeps its remaining saves', async () => {
    const h = harness();
    const run = runPredownload(h.env, 'user-1');

    await answer(h, null); // me
    await answer(h, []); // my-tokens
    await answer(h, status()); // my-status
    await answer(h, [space('w1')]);
    await vi.waitFor(() => expect(h.calls).toContain('ws:w1'));
    h.reject('ws:w1', new Error('net down')); // one failed step
    await answer(h, { boards: [board('b1', 10)], access: {} });
    await answer(h, snapshot());
    await answer(h, []);
    await run.done;

    expect(h.saved.map(([key]) => key)).toEqual(['boards', 'board:b1', 'inbox']);
  });

  it('skips the whole run while saveData is set', async () => {
    const h = harness();
    h.state.saveData = true;
    await runPredownload(h.env, 'user-1').done;
    expect(h.calls).toEqual([]);
    expect(h.markers).toEqual([]);
    expect(h.saved).toEqual([]);
  });

  it('skips a user inside the throttle window — no marker refresh', async () => {
    const h = harness({ lastRanAt: NOW - RUN_EVERY_MS + 60_000 });
    await runPredownload(h.env, 'user-1').done;
    expect(h.calls).toEqual([]);
    expect(h.markers).toEqual([]);
  });

  it('does not start while offline', async () => {
    const h = harness({ online: 'offline' });
    await runPredownload(h.env, 'user-1').done;
    expect(h.calls).toEqual([]);
  });

  it('stops when the verdict goes offline mid-run — no write, no further fetch', async () => {
    const h = harness();
    const run = runPredownload(h.env, 'user-1');

    await answer(h, null); // me
    await answer(h, []); // my-tokens
    await answer(h, status()); // my-status
    await answer(h, [space('w1')]);
    await vi.waitFor(() =>
      expect(h.calls).toEqual(['me', 'my-tokens', 'my-status', 'workspaces', 'ws:w1']),
    );

    h.state.online = 'offline'; // the verdict flips while ws:w1 parks
    h.resolve('ws:w1', detail('w1'));
    await run.done;

    expect(h.saved).toEqual([]);
    expect(h.calls).toEqual(['me', 'my-tokens', 'my-status', 'workspaces', 'ws:w1']);
    // Cut short: not recorded, so the next load tries again.
    expect(h.markers).toEqual([]);
  });

  it('stop() mid-run writes nothing — the account-switch brake', async () => {
    const h = harness();
    const run = runPredownload(h.env, 'user-1');

    await answer(h, null); // me
    await answer(h, []); // my-tokens
    await answer(h, status()); // my-status
    await answer(h, [space('w1')]);
    await vi.waitFor(() =>
      expect(h.calls).toEqual(['me', 'my-tokens', 'my-status', 'workspaces', 'ws:w1']),
    );

    run.stop(); // the user switched accounts while ws:w1 parked
    h.resolve('ws:w1', detail('w1'));
    await run.done;

    expect(h.saved).toEqual([]);
    expect(h.calls).toEqual(['me', 'my-tokens', 'my-status', 'workspaces', 'ws:w1']);
    // Cut short: not recorded, so the next load tries again.
    expect(h.markers).toEqual([]);
  });

  it('a hidden tab waits for visibility before its first fetch', async () => {
    const h = harness();
    h.state.hidden = true;
    const run = runPredownload(h.env, 'user-1');

    for (let i = 0; i < 25; i++) await Promise.resolve();
    expect(h.calls).toEqual([]);

    h.show();
    await vi.waitFor(() => expect(h.calls).toEqual(['me']));
    h.resolve('me', null);
    await answer(h, []); // my-tokens
    await answer(h, status()); // my-status
    await answer(h, []); // workspaces
    await answer(h, { boards: [], access: {} }); // boards
    await answer(h, []); // inbox
    await run.done;
  });

  it('stop() while hidden parks nothing behind — the wait unparks, the gate refuses', async () => {
    const h = harness();
    h.state.hidden = true;
    const run = runPredownload(h.env, 'user-1');

    for (let i = 0; i < 25; i++) await Promise.resolve();
    expect(h.calls).toEqual([]);
    run.stop();
    h.show(); // visibility returns after the stop
    await run.done;
    expect(h.calls).toEqual([]);
    expect(h.saved).toEqual([]);
  });
});
