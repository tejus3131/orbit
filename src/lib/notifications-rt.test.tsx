// The rt v2 inbox source's unit tests (card #293): the flag gate (flag
// off — no channel, no read, the v1 path untouched), the personal-topic
// join, the D2 re-read mechanics (one coalesced getMyInbox per notice
// burst — bell count and read state move in the landed rows), the
// workspace_invite notice waking the re-read (the #140 invite-status
// parity) while a workspace_member notice does not (the v1 bindings
// never watched memberships), and the shared fork (two consumers, one
// channel, one read). The client is a fake — the same seam the
// transport's and rt-detail's own tests use.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase-client', () => ({
  browserClient: () => ctl.client,
  realtimeAuthToken: async () => 'tok',
}));

vi.mock('./notifications', () => ({
  getMyInbox: vi.fn(async () => ctl.inbox),
}));

import { createInboxRt, inboxRtStream } from './notifications-rt';
import type { NotificationRow } from './notifications';

type FakeChannel = {
  topic: string;
  handler: ((message: { payload: unknown }) => void) | null;
  status: ((status: string) => void) | null;
};

const ME = 'b0000000-0000-4000-8000-000000000001';
const N1 = 'n0000000-0000-4000-8000-000000000001';
const N2 = 'n0000000-0000-4000-8000-000000000002';

const ctl = vi.hoisted(() => {
  const channels: FakeChannel[] = [];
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
    from: (() => {
      throw new Error('no direct table reads in the inbox path');
    }) as unknown as import('./rt/connection').RtClientLike['from'],
  };
  return {
    channels,
    client,
    inbox: [] as NotificationRow[],
    broadcast(index: number, payload: unknown): void {
      const channel = channels[index];
      if (!channel?.handler) throw new Error(`channel ${index} has no handler yet`);
      channel.handler({ payload });
    },
  };
});

const row = (id: string, over: Partial<NotificationRow> = {}): NotificationRow => ({
  id,
  kind: 'mention',
  card_id: null,
  board_id: null,
  actor_id: null,
  subject_id: null,
  body: 'a mention',
  created_at: '2026-12-05T00:00:00Z',
  seen_at: null,
  actor_name: 'Olivia',
  subject_name: null,
  subject_team_id: null,
  subject_team_name: null,
  href: null,
  card_number: null,
  card_title: null,
  board_name: null,
  invite_status: null,
  ...over,
});

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

let created: ReturnType<typeof createInboxRt> | null = null;

function makeRt(enabled: () => boolean) {
  created = createInboxRt({ enabled, meId: () => ME });
  return created;
}

beforeEach(() => {
  ctl.channels.length = 0;
  ctl.inbox = [row(N1)];
});

afterEach(() => {
  created = null;
  vi.clearAllMocks();
});

const pull = async (stream: ReturnType<ReturnType<typeof createInboxRt>['stream']>) => {
  const iterator = stream[Symbol.asyncIterator]();
  const first = await iterator.next();
  return { iterator, first };
};

describe('the flag gate (D8/A7)', () => {
  it('flag off: pulling the stream creates no channel and reads nothing', async () => {
    const rt = makeRt(() => false);
    const stream = rt.stream();
    const { first } = await pull(stream);
    expect(first.done).toBe(true);
    expect(ctl.channels).toEqual([]);
    await stream.cancel?.();
  });

  it('signed out (no id): empty stream, nothing joined', async () => {
    const rt = createInboxRt({ enabled: () => true, meId: () => null });
    const stream = rt.stream();
    const { first } = await pull(stream);
    expect(first.done).toBe(true);
    expect(ctl.channels).toEqual([]);
    await stream.cancel?.();
  });
});

describe('flag on — the personal topic drives the re-read', () => {
  it('joins user:<uid> (unversioned), lands the seed, and one notice burst is ONE re-read', async () => {
    const { getMyInbox } = await import('./notifications');
    const rt = makeRt(() => true);
    const stream = rt.stream();
    const { iterator, first } = await pull(stream);
    expect(first.done).toBe(false);
    expect(first.value.map((r: NotificationRow) => r.id)).toEqual([N1]);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    expect(ctl.channels[0]!.topic).toBe(`user:${ME}`);
    const seedReads = vi.mocked(getMyInbox).mock.calls.length;

    // A fresh mention lands on the topic: one notice → ONE re-read →
    // the next yield carries the grown inbox (the bell count moves).
    ctl.inbox = [row(N1), row(N2)];
    ctl.broadcast(0, { entity: 'notification', id: N2, op: 'insert' });
    await vi.waitFor(() => expect(vi.mocked(getMyInbox).mock.calls.length).toBe(seedReads + 1));
    const second = await iterator.next();
    expect(second.value.map((r: NotificationRow) => r.id)).toEqual([N1, N2]);

    // Three more notices in one burst (insert + the seen-at marks):
    // still ONE re-read — the coalesce the v1 channel's 120 ms debounce
    // provided, on the transport's burst.
    const afterSecond = vi.mocked(getMyInbox).mock.calls.length;
    ctl.inbox = [
      row(N1, { seen_at: '2026-12-05T01:00:00Z' }),
      row(N2, { seen_at: '2026-12-05T01:00:00Z' }),
    ];
    ctl.broadcast(0, { entity: 'notification', id: N1, op: 'update' });
    ctl.broadcast(0, { entity: 'notification', id: N1, op: 'update' });
    ctl.broadcast(0, { entity: 'notification', id: N2, op: 'update' });
    await vi.waitFor(() => expect(vi.mocked(getMyInbox).mock.calls.length).toBe(afterSecond + 1));
    const third = await iterator.next();
    // Read state moved: every row is seen (the unread count drops to 0).
    expect(third.value.every((r: NotificationRow) => r.seen_at !== null)).toBe(true);
    await stream.cancel?.();
  });

  it('an invite notice wakes the re-read (the #140 status parity); a membership notice does not', async () => {
    const { getMyInbox } = await import('./notifications');
    const rt = makeRt(() => true);
    const stream = rt.stream();
    const { iterator, first } = await pull(stream);
    expect(first.done).toBe(false);
    await vi.waitFor(() => expect(ctl.channels.length).toBe(1));
    const seedReads = vi.mocked(getMyInbox).mock.calls.length;

    ctl.broadcast(0, { entity: 'workspace_invite', id: 'i1', op: 'update' });
    await vi.waitFor(() => expect(vi.mocked(getMyInbox).mock.calls.length).toBe(seedReads + 1));
    await iterator.next();

    // The membership notice (a member's own row, 0134) is NOT an inbox
    // event: the v1 bindings never watched memberships.
    const before = vi.mocked(getMyInbox).mock.calls.length;
    ctl.broadcast(0, { entity: 'workspace_member', id: 'w1', op: 'update' });
    await settled();
    await settled();
    expect(vi.mocked(getMyInbox).mock.calls.length).toBe(before);
    await stream.cancel?.();
  });

  it('two consumers share one channel and the fork — a burst is one read for both', async () => {
    const { getMyInbox } = await import('./notifications');
    const rt = makeRt(() => true);
    const a = rt.stream();
    const b = rt.stream();
    const ia = a[Symbol.asyncIterator]();
    const ib = b[Symbol.asyncIterator]();
    const firstA = await ia.next();
    const firstB = await ib.next();
    expect(ctl.channels.length).toBe(1); // the transport ref-counts
    expect(firstB.value).toBe(firstA.value); // the fork's rows, once read
    const seedReads = vi.mocked(getMyInbox).mock.calls.length;

    ctl.inbox = [row(N1), row(N2)];
    ctl.broadcast(0, { entity: 'notification', id: N2, op: 'insert' });
    await vi.waitFor(() => expect(vi.mocked(getMyInbox).mock.calls.length).toBe(seedReads + 1));
    const nextA = await ia.next();
    const nextB = await ib.next();
    expect(nextA.value).toBe(nextB.value);
    expect(nextA.value.map((r: NotificationRow) => r.id)).toEqual([N1, N2]);
    await a.cancel?.();
    await b.cancel?.();
    await settled();
    // The last cancel tears the shared transport down.
    expect(vi.mocked(getMyInbox).mock.calls.length).toBe(seedReads + 1);
  });
});

describe('the shared wrapper (the components\u2019 entry)', () => {
  it('two inboxRtStream consumers share one fork; cancels unwind cleanly', async () => {
    const a = inboxRtStream({ enabled: () => true, meId: () => ME });
    const b = inboxRtStream({ enabled: () => true, meId: () => ME });
    const ia = a[Symbol.asyncIterator]();
    const ib = b[Symbol.asyncIterator]();
    const firstA = await ia.next();
    const firstB = await ib.next();
    expect(ctl.channels.length).toBe(1);
    expect(firstB.value).toEqual(firstA.value);
    await a.cancel?.();
    await b.cancel?.();
    await settled();
    expect(ctl.channels.length).toBe(1); // the channel was removed, not re-created
  });
});
