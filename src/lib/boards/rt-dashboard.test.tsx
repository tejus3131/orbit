// The rt v2 dashboard source's unit tests (card #292): the flag gate
// (flag off — no channel even when the source is pulled), the topic set
// (one workspace topic per membership plus the personal topic), the fold
// of workspace-topic rows into the BoardsSnapshot fork (a board row's
// targeted read result upserts and re-sorts; a null, deleted or retired
// row removes — a board the viewer cannot see never appears), the
// composite access rebuild grouped per board, and the personal topic's
// membership notice pinging the consumer (the workspace topic's roster
// rows never do). The client is a fake — the same seam the transport's
// and rt-detail's tests use.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../supabase-client', () => ({
  browserClient: () => ctl.client,
  realtimeAuthToken: async () => 'tok',
}));

vi.mock('../cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../cache')>();
  return {
    ...actual,
    cacheGet: vi.fn(async () => null),
    cachePut: vi.fn(async () => undefined),
  };
});

// The wire's offline-decision test mocks this module (top level: vitest
// hoists mocks). The rt tests never touch it — createDashboardRt takes
// its transport by injection and never reads a flag.
vi.mock('../flags/snapshot', () => ({
  getFlagSnapshot: vi.fn(async () => {
    throw new Error('offline rethrow (#254)');
  }),
  flagValue: () => false,
}));

import { createDashboardRt } from './rt-dashboard';
import { createRtTransport } from '../rt/connection';
import { connectivity } from '../offline-state';
import type { BoardsSnapshot } from './read';

/** The real transport + connectivity over the mocked client seam — the
 *  same injection production's wire performs after its lazy imports. */
const rtDeps = { createRtTransport, connectivity };

type FakeChannel = {
  topic: string;
  handler: ((message: { payload: unknown }) => void) | null;
  status: ((status: string) => void) | null;
};

const WS = 'a0000000-0000-4000-8000-000000000001';
const WS2 = 'a0000000-0000-4000-8000-000000000002';
const ME = 'b0000000-0000-4000-8000-000000000001';
const BOARD = 'c0000000-0000-4000-8000-000000000001';
const BOARD2 = 'c0000000-0000-4000-8000-000000000002';
const TEAM = 'f0000000-0000-4000-8000-000000000001';

const ctl = vi.hoisted(() => {
  const channels: FakeChannel[] = [];
  const removed: string[] = [];
  const reads: string[] = [];
  // table → the row (or rows for a by-board read) the fake answers.
  const tables = new Map<string, Record<string, unknown> | null>();
  const client = {
    channel(topic: string) {
      const channel: FakeChannel = { topic, handler: null, status: null };
      channels.push(channel);
      return {
        topic,
        on: (_event: string, _filter: unknown, handler: FakeChannel['handler']) => {
          channel.handler = handler;
          return channel;
        },
        subscribe: (callback: FakeChannel['status']) => {
          channel.status = callback;
        },
      };
    },
    removeChannel: async (channel: unknown) => {
      const topic = (channel as { topic?: string }).topic ?? '';
      removed.push(topic);
      const index = channels.findIndex((c) => c.topic === topic);
      if (index >= 0) channels.splice(index, 1);
    },
    getChannels: () => [],
    realtime: { connectionState: () => 'closed' },
    from: ((table: string) => ({
      select: (columns: string) => ({
        eq: (column: string, value: string) => {
          reads.push(`${table}[${columns}].eq(${column}=${value})`);
          const data = tables.get(table) ?? null;
          const result = { data, error: null };
          return {
            maybeSingle: async () => result,
            then: (onfulfilled: (value: typeof result) => unknown) =>
              Promise.resolve(onfulfilled(result)),
          };
        },
        in: async () => ({ data: [], error: null }),
      }),
    })) as unknown as import('../rt/connection').RtClientLike['from'],
  };
  return {
    channels,
    removed,
    reads,
    tables,
    client,
    snapshot: null as BoardsSnapshot | null,
    broadcast(index: number, payload: unknown): void {
      const channel = channels[index];
      if (!channel?.handler) throw new Error(`channel ${index} has no handler yet`);
      channel.handler({ payload });
    },
  };
});

const boardRow = (id: string, name: string, updated = '2026-12-01T00:00:00Z') => ({
  id,
  name,
  description: '',
  workspace_id: WS,
  owner_id: ME,
  access_delegation: false,
  client_op: null,
  retired_at: null,
  retired_by: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: updated,
});

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

let created: ReturnType<typeof createDashboardRt> | null = null;

function makeRt(
  enabled: () => boolean,
  over: {
    onMembershipChanged?: () => void;
    workspaceIds?: () => string[];
  } = {},
) {
  let memberships = 0;
  created = createDashboardRt({
    enabled,
    rtDeps,
    meId: () => ME,
    workspaceIds: over.workspaceIds ?? (() => [WS]),
    resnapshot: async () => ctl.snapshot,
    onMembershipChanged: () => {
      memberships += 1;
    },
  });
  return { rt: created, memberships: () => memberships };
}

/** Arm the source: pull the first value, join the topics, land the
 *  initial snapshot. Returns the iterator for the live assertions. */
async function armed(rt: ReturnType<typeof createDashboardRt>) {
  rt.syncScopes([WS], ME);
  const stream = rt.streamSource();
  const iterator = stream[Symbol.asyncIterator]();
  const first = await iterator.next();
  expect(first.done).toBe(false);
  return { stream, iterator, first };
}

beforeEach(() => {
  ctl.channels.length = 0;
  ctl.removed.length = 0;
  ctl.reads.length = 0;
  ctl.tables.clear();
  ctl.snapshot = { boards: [boardRow(BOARD, 'Roadmap')], access: {} };
});

afterEach(() => {
  created?.dispose();
  created = null;
  vi.clearAllMocks();
});

describe('the flag gate (D8/A7)', () => {
  it('flag off: the topic set and the source create no channel', async () => {
    const { rt } = makeRt(() => false);
    rt.syncScopes([WS], ME);
    const stream = rt.streamSource();
    const iterator = stream[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.done).toBe(false);
    await settled();
    expect(ctl.channels).toEqual([]);
    expect(ctl.reads).toEqual([]);
    await stream.cancel?.();
  });
});

describe('the topic set', () => {
  it('flag on: one workspace topic plus the personal topic; a removed workspace releases its topic', async () => {
    const { rt } = makeRt(() => true, { workspaceIds: () => [WS, WS2] });
    rt.syncScopes([WS, WS2], ME);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(3));
    const topics = ctl.channels.map((c) => c.topic).sort();
    expect(topics).toEqual([`user:${ME}`, `workspace:${WS}:1`, `workspace:${WS2}:1`]);
    rt.syncScopes([WS], ME);
    await vi.waitFor(() => expect(ctl.removed).toContain(`workspace:${WS2}:1`));
    expect(ctl.channels.map((c) => c.topic).sort()).toEqual([`user:${ME}`, `workspace:${WS}:1`]);
  });
});

describe('flag on — the fold into the boards fork', () => {
  it('lands the snapshot, then a board create notice (the targeted read) upserts newest-first', async () => {
    const { rt } = makeRt(() => true);
    const { iterator, stream } = await armed(rt);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(2));

    // A teammate creates a board: the D2 notice's targeted read answers
    // the full BoardSummary-shaped row (the transport's read; the fold
    // never fetches).
    ctl.tables.set('boards', boardRow(BOARD2, 'Sprint', '2026-12-05T00:00:00Z'));
    ctl.broadcast(0, { entity: 'board', id: BOARD2, op: 'insert', rev: 2 });
    const second = await iterator.next();
    expect(second.done).toBe(false);
    expect(second.value.boards.map((b: { id: string }) => b.id)).toEqual([BOARD2, BOARD]);
    expect(ctl.reads.some((r) => r.startsWith('boards['))).toBe(true);
    await stream.cancel?.();
  });

  it('a rename notice patches the row in place', async () => {
    const { rt } = makeRt(() => true);
    const { iterator, stream } = await armed(rt);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(2));

    ctl.tables.set('boards', boardRow(BOARD, 'Roadmap v2'));
    ctl.broadcast(0, { entity: 'board', id: BOARD, op: 'update', rev: 2 });
    const second = await iterator.next();
    expect(second.value.boards.find((b: { id: string }) => b.id === BOARD)?.name).toBe(
      'Roadmap v2',
    );
    await stream.cancel?.();
  });

  it('a board the viewer cannot see (null read) or a retire/delete removes the row — nothing assumed', async () => {
    const { rt } = makeRt(() => true);
    const { iterator, stream } = await armed(rt);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(2));

    // Gone or RLS-invisible: the read answers null — the board leaves
    // the list either way (D2 visibility-shaping; #268 retires too).
    ctl.tables.set('boards', null);
    ctl.broadcast(0, { entity: 'board', id: BOARD, op: 'update', rev: 2 });
    const second = await iterator.next();
    expect(second.value.boards).toEqual([]);

    ctl.tables.set('boards', boardRow(BOARD, 'Roadmap'));
    ctl.broadcast(0, { entity: 'board', id: BOARD, op: 'insert', rev: 3 });
    const third = await iterator.next();
    expect(third.value.boards.map((b: { id: string }) => b.id)).toEqual([BOARD]);

    // Retired: the row carries retired_at — off the dashboard list (#268).
    ctl.tables.set('boards', {
      ...boardRow(BOARD, 'Roadmap'),
      retired_at: '2026-12-05T00:00:00Z',
      retired_by: ME,
    });
    ctl.broadcast(0, { entity: 'board', id: BOARD, op: 'update', rev: 4 });
    const fourth = await iterator.next();
    expect(fourth.value.boards).toEqual([]);
    await stream.cancel?.();
  });

  it("an access grant rebuilds that board's access info from the composite read, per row event", async () => {
    const { rt } = makeRt(() => true);
    const { iterator, stream } = await armed(rt);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(2));

    // The composite visibility re-read: one row event per row (user
    // overrides and team grants on the same board, both directions).
    ctl.tables.set('board_access', {
      board_id: BOARD,
      user_id: ME,
      workspace_id: WS,
      access: 'view',
    });
    ctl.broadcast(0, { entity: 'board_access', id: BOARD, op: 'insert', rev: 2 });
    const second = await iterator.next();
    expect(second.value.access[BOARD]).toEqual({
      users: [{ userId: ME, access: 'view' }],
      teams: [],
    });

    // The team row only patches the name map the access rebuild reads —
    // the fork's snapshot is unchanged, so no landing (the fold's
    // touched rule); the access rows below are what the fork lands.
    ctl.tables.set('board_team_access', {
      board_id: BOARD,
      team_id: TEAM,
      workspace_id: WS,
      access: 'edit',
    });
    ctl.broadcast(0, { entity: 'team', id: TEAM, op: 'insert', row: { id: TEAM, name: 'Core' } });
    ctl.broadcast(0, { entity: 'board_team_access', id: BOARD, op: 'insert', rev: 3 });
    const fourth = await iterator.next();
    expect(fourth.value.access[BOARD]).toEqual({
      users: [{ userId: ME, access: 'view' }],
      teams: [{ teamId: TEAM, name: 'Core', access: 'edit' }],
    });
    await stream.cancel?.();
  });

  it("the personal topic's membership notice pings the consumer; the workspace topic's roster row never does", async () => {
    const { rt, memberships } = makeRt(() => true);
    const { stream } = await armed(rt);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(2));
    const wsChannel = ctl.channels.findIndex((c) => c.topic === `workspace:${WS}:1`);
    const userChannel = ctl.channels.findIndex((c) => c.topic === `user:${ME}`);

    // A teammate's roster row on the workspace topic (full row): other
    // surfaces' data — no membership ping, no fork landing.
    ctl.broadcast(wsChannel, {
      entity: 'workspace_member',
      id: WS,
      op: 'insert',
      row: { workspace_id: WS, user_id: 'b0000000-0000-4000-8000-000000000003', role: 'member' },
      rev: 2,
    });
    await settled();
    expect(memberships()).toBe(0);

    // MY membership row on the personal topic (0134: id-only, no row):
    // joined / role change / removed — the consumer revalidates.
    ctl.broadcast(userChannel, { entity: 'workspace_member', id: WS, op: 'update' });
    await vi.waitFor(() => expect(memberships()).toBe(1));
    // The quiet beat coalesces a burst (a workspace delete cascades one
    // row per member): still one ping.
    ctl.broadcast(userChannel, { entity: 'workspace_member', id: WS, op: 'delete' });
    await settled();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(memberships()).toBe(2);
    await stream.cancel?.();
  });

  it('a revision gap triggers exactly one catch-up through the snapshot path', async () => {
    const resnapshots: number[] = [];
    let createdRt: ReturnType<typeof createDashboardRt> | null = null;
    createdRt = createDashboardRt({
      enabled: () => true,
      rtDeps,
      meId: () => ME,
      workspaceIds: () => [WS],
      resnapshot: async () => {
        resnapshots.push(Date.now());
        return ctl.snapshot;
      },
    });
    created = createdRt;
    createdRt.syncScopes([WS], ME);
    const stream = createdRt.streamSource();
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    await vi.waitFor(() => expect(ctl.channels.length).toBe(2));
    // The revision cursor lives on the workspace topic (the user topic
    // is unversioned) — the broadcasts target it by name.
    const wsChannel = ctl.channels.findIndex((c) => c.topic === `workspace:${WS}:1`);

    // rev 2 lands first (the cursor's baseline), then a jump to 4: a
    // gap — one catch-up, never stacked.
    ctl.tables.set('boards', boardRow(BOARD, 'Roadmap', '2026-12-05T00:00:00Z'));
    ctl.broadcast(wsChannel, { entity: 'board', id: BOARD, op: 'update', rev: 2 });
    await iterator.next();
    expect(resnapshots.length).toBe(1); // the initial landing only

    ctl.tables.set('boards', boardRow(BOARD, 'Roadmap', '2026-12-06T00:00:00Z'));
    ctl.broadcast(wsChannel, { entity: 'board', id: BOARD, op: 'update', rev: 4 });
    // The catch-up's re-land fires first (the read is the truth; here the
    // fake's snapshot still holds the pre-gap row), then the notice read's
    // row lands on top of it.
    await iterator.next(); // the catch-up's re-land fires first
    expect(resnapshots.length).toBe(2); // initial + the gap's one catch-up
    const fourth = await iterator.next();
    expect(fourth.value.boards[0]?.updated_at).toBe('2026-12-06T00:00:00Z');
    await settled();
    expect(resnapshots.length).toBe(2); // no stacking
    await stream.cancel?.();
  });
});

describe('the dashboard wire', () => {
  // The wire's decision is the '/' route's only new failure mode: an
  // unreachable flags read (the offline contract's rethrow path on a
  // cold offline device, #291's CI pair) must decide v1 — the route
  // serves its v1 channel and mounts the watch exactly as flag-off
  // (A7) — never reject into the engine's stream (which would reset
  // the view after the cache seed painted and drop the board cards).
  it('an unreachable flags read decides v1: the fallback serves and the watch mounts', async () => {
    const { createDashboardWire } = await import('./rt-dashboard');
    let fallbackServed = 0;
    const wire = createDashboardWire({
      owner: null,
      me: () => ({ id: ME }),
      workspaces: () => [{ id: WS }],
      resnapshot: async () => null,
      fallback: async function* () {
        fallbackServed += 1;
        yield { boards: [], access: {} };
      },
    });
    const source = await wire.sourceStream();
    expect(fallbackServed).toBe(0); // the factory returned; nothing pulled yet
    const iterator = source[Symbol.asyncIterator]();
    await iterator.next();
    expect(fallbackServed).toBe(1); // the v1 channel IS the source
    expect(wire.watch()).toBe(true); // the v1 MembershipWatch mounts
    expect(wire.status()).toBe(null); // the v1 wire's own status word applies
    wire.dispose();
  });
});
