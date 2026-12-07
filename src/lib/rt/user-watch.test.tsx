// The own-profile and membership watch on the rt v2 hub (card #296): the
// replacement for the last browser `postgres_changes` bindings. The
// transport is the seam — its options are captured, so what is pinned is
// which topics are held and which events mean what.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RtScope, RtTransportOptions } from './connection';

const h = vi.hoisted(() => ({
  options: null as RtTransportOptions | null,
  acquire: vi.fn((_scope: RtScope) => {}),
  release: vi.fn((_scope: RtScope) => {}),
  poll: vi.fn(async () => {}),
  dispose: vi.fn(),
}));

vi.mock('./connection', () => ({
  createRtTransport: (options: RtTransportOptions) => {
    h.options = options;
    return { acquire: h.acquire, release: h.release, poll: h.poll, dispose: h.dispose };
  },
}));

import { createUserWatch } from './user-watch';

const ME = '5eed0000-0000-4000-8000-000000000001';
const WS_A = '5eed0000-0000-4000-8000-0000000000a1';
const WS_B = '5eed0000-0000-4000-8000-0000000000b2';

const held = (): string[] => h.acquire.mock.calls.map(([s]) => `${s.kind}:${s.id}`);

describe('createUserWatch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    for (const fn of [h.acquire, h.release, h.poll, h.dispose]) fn.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('holds the personal topic alone for the profile watch, and gates the scopes it admits', () => {
    const watch = createUserWatch({ meId: () => ME, onProfile: () => {} });
    watch.sync();
    expect(held()).toEqual([`user:${ME}`]);
    const enabled = h.options!.enabled;
    expect(enabled({ kind: 'user', id: ME })).toBe(true);
    expect(enabled({ kind: 'user', id: WS_A })).toBe(false);
    expect(enabled({ kind: 'workspace', id: WS_A })).toBe(false);
    watch.dispose();
  });

  it('a user_profile notice wakes onProfile', () => {
    const onProfile = vi.fn();
    const watch = createUserWatch({ meId: () => ME, onProfile });
    h.options!.onNotices!([{ entity: 'user_profile', id: ME, op: 'update', topicKind: 'user' }]);
    expect(onProfile).toHaveBeenCalledTimes(1);
    h.options!.onNotices!([{ entity: 'notification', id: 'n1', op: 'insert', topicKind: 'user' }]);
    expect(onProfile).toHaveBeenCalledTimes(1);
    watch.dispose();
  });

  it('the membership watch holds the user topic and each workspace topic, following the set', () => {
    let ids = [WS_A, WS_B];
    const watch = createUserWatch({
      meId: () => ME,
      workspaceIds: () => ids,
      onMembership: () => {},
    });
    watch.sync();
    expect(held().sort()).toEqual([`user:${ME}`, `workspace:${WS_A}`, `workspace:${WS_B}`].sort());
    ids = [WS_A];
    watch.sync();
    expect(h.release).toHaveBeenCalledWith({ kind: 'workspace', id: WS_B });
    watch.dispose();
    expect(h.dispose).toHaveBeenCalled();
  });

  it('my own membership row and a workspace row coalesce into one onMembership; a roster row is not mine', () => {
    const onMembership = vi.fn();
    const watch = createUserWatch({
      meId: () => ME,
      workspaceIds: () => [WS_A],
      onMembership,
    });
    const row = (entity: string, topicKind: string) =>
      ({ entity, id: WS_A, op: 'update', row: {}, topicKind }) as never;

    h.options!.onRows([row('workspace_member', 'workspace')]);
    vi.advanceTimersByTime(1000);
    expect(onMembership).not.toHaveBeenCalled();

    h.options!.onRows([row('workspace_member', 'user')]);
    h.options!.onRows([row('workspace', 'workspace')]);
    vi.advanceTimersByTime(1000);
    expect(onMembership).toHaveBeenCalledTimes(1);
    watch.dispose();
  });

  it('polls topic versions and stops on dispose', () => {
    const watch = createUserWatch({ meId: () => ME, onProfile: () => {} });
    vi.advanceTimersByTime(30_000);
    expect(h.poll).toHaveBeenCalledTimes(1);
    watch.dispose();
    vi.advanceTimersByTime(60_000);
    expect(h.poll).toHaveBeenCalledTimes(1);
  });
});
