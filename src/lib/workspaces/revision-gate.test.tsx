// The detail poll's revision gate (card #308): a tick whose workspace
// revision cursor is unchanged skips the full snapshot fetch entirely —
// the poll keeps its rhythm and the memoized snapshot answers — while a
// moved cursor (and every tick without an honest cursor answer) takes
// the full path, exactly the pre-gate behavior.
import { describe, expect, it, vi } from 'vitest';

import { createRevisionGatedRefresh } from './revision-gate';
import { EMPTY_DETAIL, type WorkspaceDetail } from './types';

const WS = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

const detail = (name: string): WorkspaceDetail => ({
  ...EMPTY_DETAIL,
  workspace: { ...EMPTY_DETAIL.workspace, id: WS, name },
});

describe('createRevisionGatedRefresh', () => {
  it('(a) an unchanged revision skips the re-fetch and the poll keeps surviving', async () => {
    const snapshot = detail('before');
    const serverRevision = vi.fn(async () => 7);
    const fetchSnapshot = vi.fn(async () => snapshot);
    const onFetched = vi.fn();
    const refresh = createRevisionGatedRefresh({
      workspaceId: () => WS,
      serverRevision,
      fetchSnapshot,
      onFetched,
    });

    // First tick: cold — the full fetch runs.
    expect(await refresh()).toBe(snapshot);
    expect(fetchSnapshot).toHaveBeenCalledTimes(1);
    expect(onFetched).toHaveBeenCalledTimes(1);

    // Ticks two and three: the cursor is still 7 — no re-fetch, the same
    // snapshot lands through the engine's ordinary merge path, and every
    // promise resolves (the interval keeps firing regardless).
    expect(await refresh()).toBe(snapshot);
    expect(await refresh()).toBe(snapshot);
    expect(fetchSnapshot).toHaveBeenCalledTimes(1);
    expect(onFetched).toHaveBeenCalledTimes(1);
    expect(serverRevision).toHaveBeenCalledTimes(3);
  });

  it('(b) a moved revision re-fetches and re-lands the fresh snapshot', async () => {
    const before = detail('before');
    const after = detail('after');
    const serverRevision = vi.fn().mockResolvedValueOnce(7).mockResolvedValueOnce(8);
    const fetchSnapshot = vi.fn().mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    const onFetched = vi.fn();
    const refresh = createRevisionGatedRefresh({
      workspaceId: () => WS,
      serverRevision,
      fetchSnapshot,
      onFetched,
    });

    expect(await refresh()).toBe(before);
    expect(await refresh()).toBe(after);
    expect(fetchSnapshot).toHaveBeenCalledTimes(2);
    expect(onFetched).toHaveBeenNthCalledWith(2, WS, after);
  });

  it('a cursor change on the same tick as the memo still re-fetches (no cross-workspace memo)', async () => {
    const other = 'c2a634e2-4f89-11d3-9a0c-0305e82c3302';
    const mine = detail('mine');
    const theirs = detail('theirs');
    const fetchSnapshot = vi.fn(async (id: string) => (id === WS ? mine : theirs));
    const refresh = createRevisionGatedRefresh({
      workspaceId: () => (fetchSnapshot.mock.calls.length === 0 ? other : WS),
      serverRevision: async () => 3,
      fetchSnapshot,
    });

    // The first tick asks another workspace, the second this one: the
    // memo keyed to the other id must never answer for WS.
    expect(await refresh()).toBe(theirs);
    expect(await refresh()).toBe(mine);
    expect(fetchSnapshot).toHaveBeenCalledTimes(2);
  });

  it('an unreadable cursor (null) has no honest answer — the full fetch owns the tick', async () => {
    const snapshot = detail('rls-hidden');
    const fetchSnapshot = vi.fn(async () => snapshot);
    const refresh = createRevisionGatedRefresh({
      workspaceId: () => WS,
      serverRevision: async () => null,
      fetchSnapshot,
    });

    await refresh();
    await refresh();
    expect(fetchSnapshot).toHaveBeenCalledTimes(2);
  });

  it('a failed cursor read degrades to the full fetch, never a throw', async () => {
    const snapshot = detail('degraded');
    const fetchSnapshot = vi.fn(async () => snapshot);
    const refresh = createRevisionGatedRefresh({
      workspaceId: () => WS,
      serverRevision: async () => {
        throw new Error('cursor read failed');
      },
      fetchSnapshot,
    });

    expect(await refresh()).toBe(snapshot);
    expect(fetchSnapshot).toHaveBeenCalledTimes(1);
  });

  it('a not-a-member answer (null) returns EMPTY and is never memoized', async () => {
    const serverRevision = vi.fn(async () => 7);
    const fetchSnapshot = vi.fn(async () => null);
    const refresh = createRevisionGatedRefresh({
      workspaceId: () => WS,
      serverRevision,
      fetchSnapshot,
    });

    expect(await refresh()).toEqual(EMPTY_DETAIL);
    // The next tick's unchanged cursor must not resurrect the empty answer.
    expect(await refresh()).toEqual(EMPTY_DETAIL);
    expect(fetchSnapshot).toHaveBeenCalledTimes(2);
  });

  it('an empty workspace id answers EMPTY without touching the server', async () => {
    const serverRevision = vi.fn();
    const fetchSnapshot = vi.fn();
    const refresh = createRevisionGatedRefresh({
      workspaceId: () => '',
      serverRevision,
      fetchSnapshot,
    });

    expect(await refresh()).toEqual(EMPTY_DETAIL);
    expect(serverRevision).not.toHaveBeenCalled();
    expect(fetchSnapshot).not.toHaveBeenCalled();
  });
});
