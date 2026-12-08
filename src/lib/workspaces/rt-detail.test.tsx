// The rt v2 workspace source's unit tests (card #291): the fold of
// workspace-topic rows into the WorkspaceDetail fork, the D2 invite
// notice's display read (email never broadcast, only re-read under RLS;
// a non-admin's null read paints nothing), the D6 feed notice never
// upserting an entity, and the revision-gap catch-up riding the existing
// snapshot path. The client is a fake — the same seam the transport's
// own tests use.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../supabase-client', () => ({
  browserClient: () => ctl.client,
  realtimeAuthToken: async () => 'tok',
}));

vi.mock('./queries', () => ({
  getWorkspaceSnapshot: vi.fn(async () => ctl.snapshot),
}));

vi.mock('../cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../cache')>();
  return {
    ...actual,
    cacheGet: vi.fn(async () => null),
    cachePut: vi.fn(async () => undefined),
  };
});

import { createWorkspaceRt } from './rt-detail';
import { EMPTY_DETAIL, type WorkspaceDetail } from './types';

type FakeChannel = {
  topic: string;
  handler: ((message: { payload: unknown }) => void) | null;
  status: ((status: string) => void) | null;
};

const WS = 'a0000000-0000-4000-8000-000000000001';
const ME = 'b0000000-0000-4000-8000-000000000001';
const U2 = 'b0000000-0000-4000-8000-000000000002';
const BOARD = 'c0000000-0000-4000-8000-000000000001';
const TAG = 'd0000000-0000-4000-8000-000000000001';
const INVITE = 'e0000000-0000-4000-8000-000000000001';

const ctl = vi.hoisted(() => {
  const channels: FakeChannel[] = [];
  const reads: string[] = [];
  // table → the row (or rows for a by-board read) the fake answers.
  const tables = new Map<string, Record<string, unknown> | Record<string, unknown>[]>();
  const client = {
    channel(topic: string) {
      const channel: FakeChannel = { topic, handler: null, status: null };
      channels.push(channel);
      return {
        on: (_event: string, _filter: unknown, handler: FakeChannel['handler']) => {
          channel.handler = handler;
          return channel;
        },
        subscribe: (callback: FakeChannel['status']) => {
          channel.status = callback;
        },
      };
    },
    removeChannel: async () => undefined,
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
    reads,
    tables,
    client,
    snapshot: null as WorkspaceDetail | null,
    broadcast(index: number, payload: unknown): void {
      const channel = channels[index];
      if (!channel?.handler) throw new Error(`channel ${index} has no handler yet`);
      channel.handler({ payload });
    },
  };
});

const snapshot = (over: Partial<WorkspaceDetail> = {}): WorkspaceDetail => ({
  ...EMPTY_DETAIL,
  workspace: { id: WS, name: 'Orbit', invite_domains: [], board_creation: 'everyone' },
  myRole: 'admin',
  members: [
    {
      user_id: ME,
      person_id: ME,
      role: 'admin',
      display_name: 'Me',
      username: 'me',
      email: 'me@example.com',
      avatar_url: null,
      created_at: '2026-01-01T00:00:00Z',
    },
  ],
  ...over,
});

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

let created: ReturnType<typeof createWorkspaceRt> | null = null;

function makeRt(over: { onSelfRemoved?: () => void } = {}) {
  let feedChanged = 0;
  created = createWorkspaceRt({
    workspaceId: () => WS,
    meId: () => ME,
    onFeedChanged: () => {
      feedChanged += 1;
    },
    ...over,
  });
  return { rt: created, feedChanged: () => feedChanged };
}

beforeEach(() => {
  ctl.channels.length = 0;
  ctl.reads.length = 0;
  ctl.tables.clear();
  ctl.snapshot = snapshot();
});

afterEach(() => {
  created?.dispose();
  created = null;
  vi.clearAllMocks();
});

describe('the fold into the detail fork', () => {
  it('joins the workspace topic (version before join), lands the snapshot, then folds a member row', async () => {
    const { rt } = makeRt();
    const stream = rt.streamSource(WS);
    const iterator = stream[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value.members.map((m: { user_id: string }) => m.user_id)).toEqual([ME]);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    expect(ctl.channels[0]!.topic).toBe(`workspace:${WS}:1`);

    // A teammate joins: the full workspace_members row (0132) patches the
    // fork; the generator re-yields the merged detail.
    ctl.broadcast(0, {
      entity: 'workspace_member',
      id: WS,
      op: 'insert',
      row: { workspace_id: WS, user_id: U2, role: 'member', created_at: '2026-12-05T00:00:00Z' },
      rev: 2,
    });
    const second = await iterator.next();
    expect(second.done).toBe(false);
    expect(second.value.members.map((m: { user_id: string }) => m.user_id)).toEqual([ME, U2]);
    // The new member carries no display columns (the trigger names its
    // own) — the profile fan-out and the relay announce paint names.
    expect(second.value.members[1]!.display_name).toBeNull();
    await stream.cancel?.();
  });

  it('folds a tag rename; the feed notice pings onFeedChanged and never upserts an entity', async () => {
    const { rt, feedChanged } = makeRt();
    const stream = rt.streamSource(WS);
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));

    ctl.broadcast(0, {
      entity: 'tag',
      id: TAG,
      op: 'update',
      row: {
        id: TAG,
        workspace_id: WS,
        name: 'Renamed',
        description: '',
        created_at: '2026-01-01T00:00:00Z',
      },
      rev: 3,
    });
    const renamed = await iterator.next();
    expect(renamed.value.tags).toEqual([{ id: TAG, name: 'Renamed', description: '' }]);

    // D6: the id-less feed notice. It means "re-read the feed query" —
    // the fork's detail is untouched (no entity id to fold, RT05), so it
    // produces NO landing of its own: the ping rides onFeedChanged only.
    const before = renamed.value;
    ctl.broadcast(0, { entity: 'feed', op: 'insert' });
    await settled();
    expect(feedChanged()).toBe(1);
    expect(before.tags).toEqual(renamed.value.tags);
    await stream.cancel?.();
  });

  it('removes the viewer and hands the page onSelfRemoved when their own membership row deletes', async () => {
    const onSelfRemoved = vi.fn();
    const { rt } = makeRt({ onSelfRemoved });
    const stream = rt.streamSource(WS);
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    ctl.broadcast(0, {
      entity: 'workspace_member',
      id: WS,
      op: 'delete',
      row: { workspace_id: WS, user_id: ME },
      rev: 4,
    });
    const next = await iterator.next();
    expect(next.value.myRole).toBeNull();
    expect(next.value.members).toEqual([]);
    expect(onSelfRemoved).toHaveBeenCalledTimes(1);
    await stream.cancel?.();
  });
});

describe('the D2 invite notice (email is never broadcast — only re-read under RLS)', () => {
  it('an unknown invite is painted through the targeted display read; the notice read carries no email', async () => {
    ctl.tables.set('workspace_invites', {
      id: INVITE,
      workspace_id: WS,
      role: 'member',
      status: 'pending',
      invited_by: ME,
      created_at: '2026-12-05T00:00:00Z',
      expires_at: '2026-12-12T00:00:00Z',
      // The row the DATABASE returns under RLS carries the email; the
      // TOPIC never did (the trigger excludes it, D2).
      email: 'new@example.com',
    });
    const { rt } = makeRt();
    const stream = rt.streamSource(WS);
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    ctl.broadcast(0, { entity: 'workspace_invite', id: INVITE, op: 'insert', rev: 5 });
    // The notice read, then the display read for the unknown invite.
    await vi.waitFor(() =>
      expect(ctl.reads.filter((read) => read.startsWith('workspace_invites[')).length).toBe(2),
    );
    const next = await iterator.next();
    const invite = next.value.invites.find((i: { id: string; email: string }) => i.id === INVITE);
    expect(invite).toEqual({
      id: INVITE,
      email: 'new@example.com',
      role: 'member',
      token: '',
      created_at: '2026-12-05T00:00:00Z',
      expires_at: '2026-12-12T00:00:00Z',
    });
    // TWO reads named the table: the transport's notice read (its column
    // list never names email) and the display read (which does — the UI's
    // own need, still RLS-scoped; the token is selected by neither).
    const inviteReads = ctl.reads.filter((read) => read.startsWith('workspace_invites['));
    expect(inviteReads.length).toBe(2);
    expect(inviteReads.some((read) => read.includes('email'))).toBe(true);
    expect(inviteReads.every((read) => !read.includes('token'))).toBe(true);
    await stream.cancel?.();
  });

  it('a non-admin read answers null (RLS) — nothing is painted, nothing assumed', async () => {
    ctl.tables.delete('workspace_invites');
    const { rt } = makeRt();
    const stream = rt.streamSource(WS);
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    ctl.broadcast(0, { entity: 'workspace_invite', id: INVITE, op: 'insert', rev: 5 });
    await settled();
    const next = await iterator.next();
    expect(next.value.invites).toEqual([]);
    await stream.cancel?.();
  });
});

describe('the composite access reads (one row event per row — grouped per burst)', () => {
  it('rebuilds the board access map from the burst full visibility set', async () => {
    ctl.tables.set('board_person_grants', [
      { board_id: BOARD, user_id: U2, workspace_id: WS, access: 'edit' },
      { board_id: BOARD, user_id: ME, workspace_id: WS, access: 'view' },
    ]);
    const { rt } = makeRt();
    const stream = rt.streamSource(WS);
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    ctl.broadcast(0, { entity: 'board_access', id: BOARD, op: 'update' });
    await settled();
    const next = await iterator.next();
    expect(next.value.access).toEqual({ [`${BOARD}:${U2}`]: 'edit', [`${BOARD}:${ME}`]: 'view' });
    await stream.cancel?.();
  });
});

describe('a grant that makes a board newly visible (#123)', () => {
  it("re-reads the snapshot once so the board joins the viewer's boards list", async () => {
    const { getWorkspaceSnapshot } = await import('./queries');
    ctl.tables.set('board_person_grants', [
      { board_id: BOARD, user_id: ME, workspace_id: WS, access: 'view' },
    ]);
    const { rt } = makeRt();
    const stream = rt.streamSource(WS);
    const iterator = stream[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value.boards.some((b: { id: string }) => b.id === BOARD)).toBe(false);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    const before = vi.mocked(getWorkspaceSnapshot).mock.calls.length;
    // The grant: RLS now shows the viewer the board, so the snapshot lists it.
    ctl.snapshot = snapshot({ boards: [{ id: BOARD, name: 'Private' }] });
    ctl.broadcast(0, { entity: 'board_access', id: BOARD, op: 'insert' });
    await settled();
    let boards: Array<{ id: string }> = [];
    for (let i = 0; i < 3 && !boards.some((b) => b.id === BOARD); i++) {
      boards = (await iterator.next()).value.boards;
    }
    expect(boards.some((b) => b.id === BOARD)).toBe(true);
    expect(vi.mocked(getWorkspaceSnapshot).mock.calls.length - before).toBe(1);
    await stream.cancel?.();
  });
});

describe('a member joining (j5)', () => {
  it('re-reads the snapshot once so the new row carries a name, not nulls', async () => {
    const { getWorkspaceSnapshot } = await import('./queries');
    const { rt } = makeRt();
    const stream = rt.streamSource(WS);
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    const before = vi.mocked(getWorkspaceSnapshot).mock.calls.length;
    const joined = {
      user_id: U2,
      person_id: U2,
      role: 'member' as const,
      display_name: 'Otto Outsider',
      username: 'otto',
      email: null,
      avatar_url: null,
      created_at: '2026-12-05T00:00:00Z',
    };
    ctl.snapshot = snapshot({ members: [joined] });
    ctl.broadcast(0, {
      entity: 'workspace_member',
      id: WS,
      op: 'insert',
      row: { workspace_id: WS, user_id: U2, role: 'member', created_at: '2026-12-05T00:00:00Z' },
    });
    await settled();
    let name: string | null = null;
    for (let i = 0; i < 3 && name !== 'Otto Outsider'; i++) {
      const next = await iterator.next();
      name =
        next.value.members.find((m: { user_id: string }) => m.user_id === U2)?.display_name ?? null;
    }
    expect(name).toBe('Otto Outsider');
    expect(vi.mocked(getWorkspaceSnapshot).mock.calls.length - before).toBe(1);
    await stream.cancel?.();
  });
});

describe('the D3 revision-gap catch-up', () => {
  it('a revision jump resnapshots ONCE through the existing snapshot path and re-lands it', async () => {
    const { getWorkspaceSnapshot } = await import('./queries');
    const { rt } = makeRt();
    const stream = rt.streamSource(WS);
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    const afterInit = vi.mocked(getWorkspaceSnapshot).mock.calls.length;

    // A teammate joins at rev 2, then the cursor jumps 2 → 5: a gap.
    ctl.broadcast(0, {
      entity: 'workspace_member',
      id: WS,
      op: 'insert',
      row: { workspace_id: WS, user_id: U2, role: 'member', created_at: '2026-12-05T00:00:00Z' },
      rev: 2,
    });
    await iterator.next();
    ctl.snapshot = snapshot({
      members: [
        {
          user_id: ME,
          person_id: ME,
          role: 'admin',
          display_name: 'Me',
          username: 'me',
          email: 'me@example.com',
          avatar_url: null,
          created_at: '2026-01-01T00:00:00Z',
        },
        {
          user_id: U2,
          person_id: U2,
          role: 'member',
          display_name: 'U2',
          username: 'u2',
          email: 'u2@example.com',
          avatar_url: null,
          created_at: '2026-12-05T00:00:00Z',
        },
      ],
    });
    ctl.broadcast(0, {
      entity: 'tag',
      id: TAG,
      op: 'update',
      row: { id: TAG, workspace_id: WS, name: 'x', description: '' },
      rev: 5,
    });
    await settled();
    // Exactly ONE catch-up: the resnapshot rode the existing snapshot fn.
    expect(vi.mocked(getWorkspaceSnapshot).mock.calls.length).toBe(afterInit + 1);
    const next = await iterator.next();
    expect(next.value.members.map((m: { user_id: string }) => m.user_id)).toEqual([ME, U2]);
    await stream.cancel?.();
  });
});
