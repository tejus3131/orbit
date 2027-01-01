// The v2 transport module's unit tests (card #288): one channel per
// topic shared by refcount, the flag gate, version-before-join, the
// poll-driven rotate, the refused join, the drop + exactly-one
// catch-up, and the D2 notice coalescing. The client is a fake — the
// module's narrow seam keeps the database out of the unit scope.
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { FoldEvent } from '../board-fold';
import type { RtEntity } from './envelope';
import { resetSpikeNumbers, spikeNumbers } from './metrics';
import {
  createRtTransport,
  envelopeToOutcomes,
  type RtClientLike,
  type RtRowEvent,
  type RtScope,
} from './connection';

type FakeChannel = {
  topic: string;
  handler: ((message: { payload: unknown }) => void) | null;
  status: ((status: string, err?: unknown) => void) | null;
};

/** The server's phx_reply refusal: realtime-js wraps the reply payload as
 *  the Error's cause (`new Error(message, { cause: error })`). */
const refusal = (reason = 'unauthorized'): Error => new Error(reason, { cause: { reason } });

/** A transport-level error as realtime-js normalizes it: a CloseEvent (code
 *  + type), a transport Event (type), or a bare Error (heartbeat timeout). */
const socketClosed = (): Error =>
  new Error('socket closed: 1006', {
    cause: { code: 1006, reason: 'abnormal closure', type: 'close' },
  });
const transportFailure = (): Error =>
  new Error('channel error: transport failure', { cause: { type: 'error' } });
const heartbeatTimeout = (): Error => new Error('heartbeat timeout');

/** A fake client: records channel/topic calls, hands tests the channels
 *  to drive (statuses + broadcasts), and answers the targeted notice
 *  reads from a rows map. */
function makeClient() {
  const channels: FakeChannel[] = [];
  const removed: FakeChannel[] = [];
  const calls: string[] = [];
  const rows = new Map<string, Record<string, unknown> | Array<Record<string, unknown>>>();
  const client: RtClientLike = {
    channel(topic: string) {
      calls.push(`channel:${topic}`);
      const channel: FakeChannel = { topic, handler: null, status: null };
      channels.push(channel);
      return {
        on: (_event, _filter, handler) => {
          channel.handler = handler;
          return channel;
        },
        subscribe: (callback) => {
          channel.status = callback;
        },
      };
    },
    removeChannel: async (channel) => {
      removed.push(channel as unknown as FakeChannel);
    },
    // The eq builder is thenable in the real client (the module awaits it
    // for the composite reads); the fake models both shapes — the
    // thenable await answers the byBoard reads (arrays included),
    // maybeSingle the single-row ones.
    from: ((table: string) => ({
      select: () => ({
        eq: (_column: string, value: string) => {
          calls.push(`read:${table}`);
          const data = rows.get(`${table}:${value}`) ?? null;
          const result = { data, error: null };
          return {
            then: (onfulfilled: (value: { data: unknown; error: unknown }) => unknown) =>
              onfulfilled(result),
            maybeSingle: async () => result,
          };
        },
        in: async () => ({ data: [], error: null }),
      }),
    })) as unknown as RtClientLike['from'],
  };
  return { client, channels, removed, calls, rows };
}

type Harness = ReturnType<typeof makeClient>;

function makeTransport(
  harness: Harness,
  over: {
    enabled?: (scope: RtScope) => boolean;
    readVersions?: (keys: string[]) => Promise<Map<string, number>>;
    authToken?: () => Promise<string | null>;
    catchUp?: (scope: RtScope, sinceRev: number) => void | Promise<void>;
    burstMs?: number;
    onNotices?: Parameters<typeof createRtTransport>[0]['onNotices'];
  } = {},
) {
  const foldBatches: FoldEvent[][] = [];
  const rowBatches: RtRowEvent[][] = [];
  const denied: RtScope[] = [];
  let feedChanged = 0;
  const transport = createRtTransport({
    enabled: over.enabled ?? (() => true),
    onFoldEvents: (events) => foldBatches.push(events),
    onRows: (rows) => rowBatches.push(rows),
    onFeedChanged: () => {
      feedChanged += 1;
    },
    onNotices: over.onNotices,
    onDenied: (scope) => denied.push(scope),
    catchUp: over.catchUp,
    client: harness.client,
    readVersions: over.readVersions ?? (async () => new Map()),
    authToken: over.authToken ?? (async () => 'tok'),
    burstMs: over.burstMs ?? 10,
  });
  return { transport, foldBatches, rowBatches, denied, feedChanged: () => feedChanged };
}

const board = (id = 'b1'): RtScope => ({ kind: 'board', id });
const broadcast = (harness: Harness, channelIndex: number, payload: unknown): void => {
  const channel = harness.channels[channelIndex];
  if (!channel?.handler) throw new Error(`channel ${channelIndex} has no handler yet`);
  channel.handler({ payload });
};

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  resetSpikeNumbers();
  vi.restoreAllMocks();
});

describe('the flag gate (D8/A7)', () => {
  it('flag off: no channel is created, nothing else runs', async () => {
    const harness = makeClient();
    const { transport } = makeTransport(harness, { enabled: () => false });
    transport.acquire(board());
    transport.acquire({ kind: 'workspace', id: 'w1' });
    transport.acquire({ kind: 'user', id: 'u1' });
    await settled();
    expect(harness.channels).toEqual([]);
    expect(harness.calls).toEqual([]);
    await transport.poll();
    expect(harness.calls).toEqual([]);
  });
});

describe('refcounted channels (A6/L1 rule 4)', () => {
  it('two consumers of one topic share one channel; the last release removes it', async () => {
    const harness = makeClient();
    const { transport } = makeTransport(harness);
    transport.acquire(board());
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    expect(harness.calls).toEqual(['channel:board:b1:1']);
    transport.release(board());
    await settled();
    expect(harness.removed).toEqual([]); // one consumer left — the channel stays
    transport.release(board());
    expect(harness.removed.length).toBe(1);
    expect(harness.calls).toEqual(['channel:board:b1:1']); // never re-created
  });

  it('two parts of the app on one topic both hear it, and one may leave', async () => {
    const harness = makeClient();
    const first = makeTransport(harness, { onNotices: () => {} });
    const heard: string[] = [];
    const second = makeTransport(harness, {
      onNotices: (notices) => heard.push(...notices.map((notice) => notice.id)),
    });
    first.transport.acquire(board());
    second.transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    await settled();
    first.transport.release(board());
    expect(harness.removed).toEqual([]);
    broadcast(harness, 0, {
      entity: 'board',
      id: '00000000-0000-4000-8000-000000000001',
      op: 'update',
      rev: 1,
    });
    await vi.waitFor(() => expect(heard).toEqual(['00000000-0000-4000-8000-000000000001']));
    second.transport.dispose();
    expect(harness.removed.length).toBe(1);
  });

  it('the token is on the socket before subscribe (session-before-subscribe)', async () => {
    const harness = makeClient();
    const order: string[] = [];
    const { transport } = makeTransport(harness, {
      authToken: async () => {
        order.push('auth');
        return 'tok';
      },
    });
    // The channel call records itself into harness.calls as it happens.
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    order.push('channel');
    expect(order).toEqual(['auth', 'channel']);
  });

  it('the version is read before join; a user topic is unversioned', async () => {
    const harness = makeClient();
    const readKeys: string[][] = [];
    const { transport } = makeTransport(harness, {
      readVersions: async (keys) => {
        readKeys.push(keys);
        return new Map([['board:b1', 3]]);
      },
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    expect(harness.channels[0]!.topic).toBe('board:b1:3');
    expect(readKeys).toEqual([['board:b1']]);
    transport.acquire({ kind: 'user', id: 'u1' });
    await vi.waitFor(() => expect(harness.channels.length).toBe(2));
    expect(harness.channels[1]!.topic).toBe('user:u1');
    expect(readKeys).toEqual([['board:b1']]); // the user topic skipped the read
  });
});

describe('refused joins (the denied state)', () => {
  it('one blind rejoin, then denied — never retried forever', async () => {
    const harness = makeClient();
    const denied: RtScope[] = [];
    const transport = createRtTransport({
      enabled: () => true,
      onFoldEvents: () => {},
      onRows: () => {},
      onDenied: (scope) => denied.push(scope),
      client: harness.client,
      readVersions: async () => new Map(),
      authToken: async () => 'tok',
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    harness.channels[0]!.status?.('CHANNEL_ERROR', refusal()); // the blind rejoin fires
    await vi.waitFor(() => expect(harness.channels.length).toBe(2));
    harness.channels[1]!.status?.('CHANNEL_ERROR', refusal()); // refused again → denied
    await settled();
    expect(denied).toEqual([board()]);
    expect(harness.channels.length).toBe(2);
    // A third error (the removed channel's tail) cannot re-join or re-deny.
    harness.channels[1]!.status?.('CHANNEL_ERROR', refusal());
    await settled();
    expect(harness.channels.length).toBe(2);
    expect(denied.length).toBe(1);
  });
});

describe('a socket-level outage is retried, never counted as a refusal', () => {
  it('two channel errors from a blocked socket do not deny; the topic rejoins after the block', async () => {
    const harness = makeClient();
    const denied: RtScope[] = [];
    const statuses: string[] = [];
    const transport = createRtTransport({
      enabled: () => true,
      onFoldEvents: () => {},
      onRows: () => {},
      onDenied: (scope) => denied.push(scope),
      onStatus: (_scope, status) => statuses.push(status),
      client: harness.client,
      readVersions: async () => new Map(),
      authToken: async () => 'tok',
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    // The blocked socket fans its error out per channel, twice. Both are
    // transport-level: the socket is gone, the server never answered.
    harness.channels[0]!.status?.('CHANNEL_ERROR', socketClosed());
    harness.channels[0]!.status?.('CHANNEL_ERROR', transportFailure());
    await settled();
    expect(denied).toEqual([]);
    // The channel is left to realtime-js's reconnect ladder: no blind
    // rejoin, no removal, no fresh channel while the socket is down.
    expect(harness.removed).toEqual([]);
    expect(harness.channels.length).toBe(1);
    expect(statuses).toEqual(['reconnecting', 'reconnecting']);
    // The network heals: realtime-js re-subscribes the SAME channel and
    // the topic is live again — never permanently denied.
    harness.channels[0]!.status?.('SUBSCRIBED');
    expect(statuses).toEqual(['reconnecting', 'reconnecting', 'connected']);
    harness.channels[0]!.status?.('CHANNEL_ERROR', refusal());
    await vi.waitFor(() => expect(harness.channels.length).toBe(2));
    expect(denied).toEqual([]); // a refusal after recovery still gets its one rejoin
  });

  it('a heartbeat timeout (a bare Error) is a socket error too', async () => {
    const harness = makeClient();
    const denied: RtScope[] = [];
    const transport = createRtTransport({
      enabled: () => true,
      onFoldEvents: () => {},
      onRows: () => {},
      onDenied: (scope) => denied.push(scope),
      client: harness.client,
      readVersions: async () => new Map(),
      authToken: async () => 'tok',
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    harness.channels[0]!.status?.('CHANNEL_ERROR', heartbeatTimeout());
    harness.channels[0]!.status?.('TIMED_OUT'); // no reply either: ambiguous, not a refusal
    await settled();
    expect(denied).toEqual([]);
    expect(harness.channels.length).toBe(1);
    harness.channels[0]!.status?.('SUBSCRIBED');
    expect(harness.removed).toEqual([]);
  });
});

describe('the wire status words (the Offline chip v2 source, card #289 follow-up)', () => {
  it('reports connected on SUBSCRIBED and closed on the socket drop', async () => {
    const harness = makeClient();
    const statuses: string[] = [];
    const transport = createRtTransport({
      enabled: () => true,
      onFoldEvents: () => {},
      onRows: () => {},
      onStatus: (_scope, status) => statuses.push(status),
      client: harness.client,
      readVersions: async () => new Map(),
      authToken: async () => 'tok',
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    harness.channels[0]!.status?.('SUBSCRIBED');
    expect(statuses).toEqual(['connected']);
    // The socket drop: supabase-js re-subscribes on its own — the chip's
    // word is closed, exactly the v1 wire's offline word.
    harness.channels[0]!.status?.('CLOSED');
    expect(statuses).toEqual(['connected', 'closed']);
    harness.channels[0]!.status?.('SUBSCRIBED');
    expect(statuses).toEqual(['connected', 'closed', 'connected']);
  });

  it('reports reconnecting on a channel error, closed once the join is denied', async () => {
    const harness = makeClient();
    const statuses: string[] = [];
    const transport = createRtTransport({
      enabled: () => true,
      onFoldEvents: () => {},
      onRows: () => {},
      onStatus: (_scope, status) => statuses.push(status),
      client: harness.client,
      readVersions: async () => new Map(),
      authToken: async () => 'tok',
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    harness.channels[0]!.status?.('CHANNEL_ERROR', refusal()); // the blind rejoin
    await vi.waitFor(() => expect(harness.channels.length).toBe(2));
    expect(statuses).toEqual(['reconnecting']);
    harness.channels[1]!.status?.('SUBSCRIBED');
    expect(statuses).toEqual(['reconnecting', 'connected']);
    // A SUBSCRIBED re-arms the blind rejoin: the next error rejoins once
    // more, and THAT channel's failure (never subscribed) is the deny.
    harness.channels[1]!.status?.('CHANNEL_ERROR', refusal());
    await vi.waitFor(() => expect(harness.channels.length).toBe(3));
    expect(statuses).toEqual(['reconnecting', 'connected', 'reconnecting']);
    harness.channels[2]!.status?.('CHANNEL_ERROR', refusal()); // refused again → denied
    await settled();
    // The TIMED_OUT word first (the wire is down), then the deny's
    // closed — never retried silently from here.
    expect(statuses).toEqual([
      'reconnecting',
      'connected',
      'reconnecting',
      'reconnecting',
      'closed',
    ]);
  });
});

describe('socket drop, reconnect and the catch-up call', () => {
  it('a revision gap triggers exactly one catch-up while it is in flight', async () => {
    const harness = makeClient();
    let releaseCatchUp: (() => void) | undefined;
    const catchUps: Array<[RtScope, number]> = [];
    const { transport, foldBatches } = makeTransport(harness, {
      catchUp: (scope, sinceRev) =>
        new Promise<void>((resolve) => {
          catchUps.push([scope, sinceRev]);
          releaseCatchUp = resolve;
        }),
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    const first = harness.channels[0]!;
    await vi.waitFor(() => expect(first.status).not.toBeNull());
    first.status?.('SUBSCRIBED');
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 5 });
    expect(foldBatches).toEqual([[{ kind: 'card-row', row: { id: 'c1' } }]]);
    expect(catchUps).toEqual([]); // rev 5 on a fresh cursor is no gap

    // The drop: supabase-js re-subscribes the same channel object; the
    // module's job is the gap catch-up on the next revision.
    first.status?.('CLOSED');
    first.status?.('SUBSCRIBED');
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 9 });
    expect(catchUps).toEqual([[board(), 5]]); // exactly one, at the last seen rev
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 12 });
    expect(catchUps.length).toBe(1); // in flight — gaps queue, never stack
    releaseCatchUp?.();
    await settled();
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 20 });
    expect(catchUps).toEqual([
      [board(), 5],
      [board(), 12],
    ]); // a NEW gap after the call resolved may fire again
  });
});

describe('an outage healed by the retry ladder (card #322, row 7)', () => {
  it('keeps the cursor across the outage; the first live event past it calls catch-up once', async () => {
    const harness = makeClient();
    const catchUps: Array<[RtScope, number]> = [];
    const { transport, denied } = makeTransport(harness, {
      catchUp: (scope, sinceRev) => {
        catchUps.push([scope, sinceRev]);
      },
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    const channel = harness.channels[0]!;
    await vi.waitFor(() => expect(channel.status).not.toBeNull());
    channel.status?.('SUBSCRIBED');
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 5 });
    expect(catchUps).toEqual([]);

    // The kill: the socket closes, then the ladder's early re-open attempts
    // fail — a socket error per channel, never a refusal. Events committed
    // meanwhile (revs 6-9) are never delivered here.
    channel.status?.('CLOSED');
    channel.status?.('CHANNEL_ERROR', socketClosed());
    channel.status?.('CHANNEL_ERROR', transportFailure());
    await settled();
    expect(denied).toEqual([]);
    expect(harness.channels.length).toBe(1); // no blind rejoin, no fresh channel

    // The ladder heals: realtime-js re-subscribes the SAME channel. Healing
    // alone is not a trigger (zero blind refetch) ...
    channel.status?.('SUBSCRIBED');
    await settled();
    expect(catchUps).toEqual([]);

    // ... the first live event past the cursor is: one catch-up, at the
    // cursor held across the outage.
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 10 });
    expect(catchUps).toEqual([[board(), 5]]);
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 11 });
    expect(catchUps.length).toBe(1); // contiguous after the gap: nothing more
  });

  it('an outage in which nothing was committed is no gap: no catch-up at all', async () => {
    const harness = makeClient();
    const catchUps: number[] = [];
    const { transport } = makeTransport(harness, {
      catchUp: (_scope, sinceRev) => {
        catchUps.push(sinceRev);
      },
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    const channel = harness.channels[0]!;
    await vi.waitFor(() => expect(channel.status).not.toBeNull());
    channel.status?.('SUBSCRIBED');
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 5 });
    channel.status?.('CLOSED');
    channel.status?.('CHANNEL_ERROR', socketClosed());
    channel.status?.('SUBSCRIBED');
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 6 });
    broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 7 });
    // The e2e's row 7 mistook exactly this for a defect when its burst
    // happened to commit after the ladder's heal.
    expect(catchUps).toEqual([]);
  });
});

describe('rotation (the durable poll is the truth)', () => {
  it('a version change on the poll rejoins under the new name — no notice needed', async () => {
    const harness = makeClient();
    let version = 1;
    const { transport, foldBatches } = makeTransport(harness, {
      readVersions: async (keys) => new Map(keys.map((key) => [key, version])),
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    expect(harness.channels[0]!.topic).toBe('board:b1:1');
    harness.channels[0]!.status?.('SUBSCRIBED');
    broadcast(harness, 0, { entity: 'revision', id: 'b1', op: 'update', rev: 7 });
    expect(foldBatches).toEqual([[{ kind: 'revision', value: 7 }]]);

    version = 2; // no rotate notice arrived — the poll detects it anyway
    await transport.poll();
    expect(harness.removed.length).toBe(1);
    await vi.waitFor(() => expect(harness.channels.length).toBe(2));
    expect(harness.channels[1]!.topic).toBe('board:b1:2');

    await transport.poll(); // same version again: no further rotate
    expect(harness.removed.length).toBe(1);
    expect(harness.channels.length).toBe(2);
  });

  it('the revision cursor survives the rotate (no phantom gap)', async () => {
    const harness = makeClient();
    let version = 1;
    const catchUps: number[] = [];
    const { transport } = makeTransport(harness, {
      readVersions: async (keys) => new Map(keys.map((key) => [key, version])),
      catchUp: (_scope, sinceRev) => {
        catchUps.push(sinceRev);
      },
    });
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    harness.channels[0]!.status?.('SUBSCRIBED');
    broadcast(harness, 0, { entity: 'revision', id: 'b1', op: 'update', rev: 7 });
    version = 2;
    await transport.poll();
    await vi.waitFor(() => expect(harness.channels.length).toBe(2));
    harness.channels[1]!.status?.('SUBSCRIBED');
    broadcast(harness, 1, { entity: 'revision', id: 'b1', op: 'update', rev: 8 });
    expect(catchUps).toEqual([]); // rev 8 continues 7 — continuity holds
  });
});

describe('the workspace-side rows and the feed ping', () => {
  it('full rows go to the store vocabulary; a board-topic team_member resyncs', async () => {
    const harness = makeClient();
    const { transport, rowBatches, foldBatches } = makeTransport(harness);
    transport.acquire({ kind: 'workspace', id: 'w1' });
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    harness.channels[0]!.status?.('SUBSCRIBED');
    broadcast(harness, 0, {
      entity: 'team_member',
      id: 'tm1',
      op: 'update',
      row: { team_id: 't1', user_id: 'u1', role: 'admin' },
    });
    expect(rowBatches).toEqual([
      [
        {
          entity: 'team_member',
          id: 'tm1',
          op: 'update',
          topicKind: 'workspace',
          row: { team_id: 't1', user_id: 'u1', role: 'admin' },
        },
      ],
    ]);
    expect(foldBatches).toEqual([]);

    const boardHarness = makeClient();
    const boardSide = makeTransport(boardHarness);
    boardSide.transport.acquire(board());
    await vi.waitFor(() => expect(boardHarness.channels.length).toBe(1));
    boardHarness.channels[0]!.status?.('SUBSCRIBED');
    broadcast(boardHarness, 0, { entity: 'team_member', id: 'tm1', op: 'update', row: {} });
    expect(boardSide.foldBatches).toEqual([[{ kind: 'resync', trigger: 'access' }]]);
  });

  it('the id-less feed notice pings onFeedChanged with no read', async () => {
    const harness = makeClient();
    const { transport, feedChanged } = makeTransport(harness);
    transport.acquire({ kind: 'workspace', id: 'w1' });
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    harness.channels[0]!.status?.('SUBSCRIBED');
    broadcast(harness, 0, { entity: 'feed', op: 'update' });
    expect(feedChanged()).toBe(1);
    expect(harness.calls.filter((call) => call.startsWith('read:'))).toEqual([]);
  });
});

describe('D2 notices: one coalesced targeted read per row', () => {
  it('three notices for one row in a burst read it once', async () => {
    vi.useFakeTimers();
    try {
      const harness = makeClient();
      harness.rows.set('notifications:n1', { id: 'n1', kind: 'mention' });
      harness.rows.set('notifications:n2', { id: 'n2', kind: 'assignment' });
      const { transport, rowBatches } = makeTransport(harness, { burstMs: 10 });
      transport.acquire({ kind: 'user', id: 'u1' });
      await vi.waitFor(() => expect(harness.channels.length).toBe(1));
      harness.channels[0]!.status?.('SUBSCRIBED');
      broadcast(harness, 0, { entity: 'notification', id: 'n1', op: 'insert' });
      broadcast(harness, 0, { entity: 'notification', id: 'n1', op: 'update' });
      broadcast(harness, 0, { entity: 'notification', id: 'n1', op: 'update' });
      broadcast(harness, 0, { entity: 'notification', id: 'n2', op: 'insert' });
      await vi.advanceTimersByTimeAsync(10);
      // One read per ROW (n1, n2), not per notice (four arrived).
      expect(harness.calls.filter((call) => call.startsWith('read:')).length).toBe(2);
      const rows = rowBatches.flat();
      expect(rows.filter((row) => row.id === 'n1').length).toBe(1);
      expect(rows).toContainEqual({
        entity: 'notification',
        id: 'n2',
        op: 'insert',
        topicKind: 'user',
        row: { id: 'n2', kind: 'assignment' },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('a board notice folds its read result with no refetch (A5)', async () => {
    vi.useFakeTimers();
    try {
      const harness = makeClient();
      harness.rows.set('boards:b1', { id: 'b1', name: 'Renamed' });
      const { transport, foldBatches, rowBatches } = makeTransport(harness, { burstMs: 10 });
      transport.acquire(board());
      await vi.waitFor(() => expect(harness.channels.length).toBe(1));
      harness.channels[0]!.status?.('SUBSCRIBED');
      broadcast(harness, 0, { entity: 'board', id: 'b1', op: 'update' });
      await vi.advanceTimersByTimeAsync(10);
      expect(rowBatches).toEqual([
        [
          {
            entity: 'board',
            id: 'b1',
            op: 'update',
            topicKind: 'board',
            row: { id: 'b1', name: 'Renamed' },
          },
        ],
      ]);
      expect(foldBatches).toEqual([[{ kind: 'board-row', row: { id: 'b1', name: 'Renamed' } }]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a gone board row folds a resync, not a resurrection', async () => {
    vi.useFakeTimers();
    try {
      const harness = makeClient();
      const { transport, foldBatches } = makeTransport(harness, { burstMs: 10 });
      transport.acquire(board());
      await vi.waitFor(() => expect(harness.channels.length).toBe(1));
      harness.channels[0]!.status?.('SUBSCRIBED');
      broadcast(harness, 0, { entity: 'board', id: 'b1', op: 'delete' });
      await vi.advanceTimersByTimeAsync(10);
      expect(foldBatches).toEqual([[{ kind: 'resync', trigger: 'board-delete' }]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the consumer-owned notice path (card #293): the burst is handed over whole, unread here', async () => {
    vi.useFakeTimers();
    try {
      const harness = makeClient();
      harness.rows.set('notifications:n1', { id: 'n1', kind: 'mention' });
      const notices: Array<{ entity: string; id: string; op: string }> = [];
      const { transport } = makeTransport(harness, {
        burstMs: 10,
        onNotices: (batch) => {
          for (const notice of batch) notices.push(notice);
        },
      });
      transport.acquire({ kind: 'user', id: 'u1' });
      await vi.waitFor(() => expect(harness.channels.length).toBe(1));
      harness.channels[0]!.status?.('SUBSCRIBED');
      broadcast(harness, 0, { entity: 'notification', id: 'n1', op: 'insert' });
      broadcast(harness, 0, { entity: 'notification', id: 'n1', op: 'update' });
      broadcast(harness, 0, { entity: 'workspace_invite', id: 'i1', op: 'insert' });
      await vi.advanceTimersByTimeAsync(10);
      // Coalesced per row (two entries), delivered ONCE per burst — and
      // the generic targeted read never ran (the consumer's joined
      // re-read IS the D2 read; a second would be dead weight).
      expect(notices).toEqual([
        { entity: 'notification', id: 'n1', op: 'update', topicKind: 'user' },
        { entity: 'workspace_invite', id: 'i1', op: 'insert', topicKind: 'user' },
      ]);
      expect(harness.calls.filter((call) => call.startsWith('read:')).length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the empty re-read (card #306)', () => {
  /** A workspace scope subscribed, with the composite access rows the
   *  viewer can see delivered once (the ledger's "seen" state). */
  async function seenWorkspace(
    harness: Harness,
    rows: Record<string, unknown> | Array<Record<string, unknown>>,
  ) {
    const catchUps: Array<{ scope: RtScope; sinceRev: number }> = [];
    const { transport, foldBatches, rowBatches } = makeTransport(harness, {
      burstMs: 10,
      catchUp: (scope, sinceRev) => {
        catchUps.push({ scope, sinceRev });
      },
    });
    transport.acquire({ kind: 'workspace', id: 'w1' });
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    harness.channels[0]!.status?.('SUBSCRIBED');
    harness.rows.set('board_person_grants:b1', rows);
    broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'update' });
    await vi.advanceTimersByTimeAsync(10);
    return { transport, catchUps, foldBatches, rowBatches };
  }

  it('access removed: an empty re-read after delivered rows fires the scope catch-up, no rows', async () => {
    vi.useFakeTimers();
    try {
      const harness = makeClient();
      const first = await seenWorkspace(harness, [
        { board_id: 'b1', user_id: 'u2', access: 'edit' },
      ]);
      // The nonempty read folded as rows — no refetch (A5).
      expect(first.rowBatches.length).toBe(1);
      expect(first.catchUps).toEqual([]);
      // Now every row the viewer could see is gone: the re-read is empty.
      harness.rows.set('board_person_grants:b1', []);
      broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'delete' });
      await vi.advanceTimersByTimeAsync(10);
      // The empty read delivered nothing and resynced THE AFFECTED SCOPE
      // only — the consumer's own catch-up seam, not a blanket refetch.
      expect(first.rowBatches.length).toBe(1);
      expect(first.foldBatches).toEqual([]); // workspace surfaces fold through rows, not folds
      expect(first.catchUps).toEqual([{ scope: { kind: 'workspace', id: 'w1' }, sinceRev: 0 }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('genuinely empty: nothing was ever delivered for the key — no resync, nothing folded', async () => {
    vi.useFakeTimers();
    try {
      const harness = makeClient();
      // The viewer never held rows for this board (the read starts empty
      // and stays empty — e.g. a roster the viewer cannot see at all).
      const { catchUps, foldBatches, rowBatches } = await seenWorkspace(harness, []);
      harness.rows.set('board_person_grants:b1', []);
      broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'update' });
      await vi.advanceTimersByTimeAsync(10);
      expect(catchUps).toEqual([]);
      expect(foldBatches).toEqual([]);
      expect(rowBatches).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the resync is scoped to the affected scope, never a blanket call', async () => {
    vi.useFakeTimers();
    try {
      const harness = makeClient();
      const catchUps: RtScope[] = [];
      const { transport, rowBatches } = makeTransport(harness, {
        burstMs: 10,
        catchUp: (scope) => {
          catchUps.push(scope);
        },
      });
      transport.acquire({ kind: 'workspace', id: 'w1' });
      transport.acquire({ kind: 'workspace', id: 'w2' });
      await vi.waitFor(() => expect(harness.channels.length).toBe(2));
      harness.channels[0]!.status?.('SUBSCRIBED');
      harness.channels[1]!.status?.('SUBSCRIBED');
      // Only w1's viewer ever saw rows for b1; only w1 loses them.
      harness.rows.set('board_person_grants:b1', [
        { board_id: 'b1', user_id: 'u2', access: 'edit' },
      ]);
      broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'update' });
      await vi.advanceTimersByTimeAsync(10);
      expect(rowBatches.length).toBe(1);
      harness.rows.set('board_person_grants:b1', []);
      broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'delete' });
      await vi.advanceTimersByTimeAsync(10);
      expect(catchUps).toEqual([{ kind: 'workspace', id: 'w1' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a resync already in flight is never stacked (the pending gap)', async () => {
    vi.useFakeTimers();
    try {
      const harness = makeClient();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const catchUps: RtScope[] = [];
      const { transport, rowBatches } = makeTransport(harness, {
        burstMs: 10,
        catchUp: (scope) => {
          catchUps.push(scope);
          return gate;
        },
      });
      transport.acquire({ kind: 'workspace', id: 'w1' });
      await vi.waitFor(() => expect(harness.channels.length).toBe(1));
      harness.channels[0]!.status?.('SUBSCRIBED');
      harness.rows.set('board_person_grants:b1', [
        { board_id: 'b1', user_id: 'u2', access: 'edit' },
      ]);
      broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'update' });
      await vi.advanceTimersByTimeAsync(10);
      // The loss: one scoped resync fires and stays in flight.
      harness.rows.set('board_person_grants:b1', []);
      broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'delete' });
      await vi.advanceTimersByTimeAsync(10);
      expect(catchUps).toEqual([{ kind: 'workspace', id: 'w1' }]);
      // Rows return and vanish again while the first resync is still in
      // flight — the second loss queues behind it, never stacks.
      harness.rows.set('board_person_grants:b1', [
        { board_id: 'b1', user_id: 'u3', access: 'view' },
      ]);
      broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'update' });
      await vi.advanceTimersByTimeAsync(10);
      expect(rowBatches.length).toBe(2);
      harness.rows.set('board_person_grants:b1', []);
      broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'delete' });
      await vi.advanceTimersByTimeAsync(10);
      expect(catchUps).toEqual([{ kind: 'workspace', id: 'w1' }]);
      release();
      await gate;
      expect(catchUps).toEqual([{ kind: 'workspace', id: 'w1' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a board-topic empty re-read always folds the resync (unchanged); no catch-up call', async () => {
    vi.useFakeTimers();
    try {
      const harness = makeClient();
      const catchUps: RtScope[] = [];
      const { transport, foldBatches } = makeTransport(harness, {
        burstMs: 10,
        catchUp: (scope) => {
          catchUps.push(scope);
        },
      });
      transport.acquire(board());
      await vi.waitFor(() => expect(harness.channels.length).toBe(1));
      harness.channels[0]!.status?.('SUBSCRIBED');
      harness.rows.set('board_person_grants:b1', []);
      broadcast(harness, 0, { entity: 'board_access', id: 'b1', op: 'delete' });
      await vi.advanceTimersByTimeAsync(10);
      expect(foldBatches).toEqual([[{ kind: 'resync', trigger: 'access' }]]);
      expect(catchUps).toEqual([]); // the fold IS the board page's resync
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('malformed payloads', () => {
  it('are dropped and counted, never thrown', async () => {
    const harness = makeClient();
    const { transport, foldBatches, rowBatches } = makeTransport(harness);
    transport.acquire(board());
    await vi.waitFor(() => expect(harness.channels.length).toBe(1));
    harness.channels[0]!.status?.('SUBSCRIBED');
    expect(() => broadcast(harness, 0, null)).not.toThrow();
    expect(() => broadcast(harness, 0, 'nope')).not.toThrow();
    expect(() => broadcast(harness, 0, { entity: 'card' })).not.toThrow(); // no id
    expect(() => broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'upsert' })).not.toThrow();
    expect(() =>
      broadcast(harness, 0, { entity: 'card', id: 'c1', op: 'update', row: 4 }),
    ).not.toThrow();
    await settled();
    expect(foldBatches).toEqual([]);
    expect(rowBatches).toEqual([]);
    expect(spikeNumbers().decodeMisses).toBeGreaterThanOrEqual(4);
  });
});

describe('envelopeToOutcomes (the ADR payload table)', () => {
  it('decodes every entity in the ADR table, per its payload column', () => {
    // The board-side data plane folds into the existing vocabulary.
    expect(
      envelopeToOutcomes({ entity: 'list', id: 'l1', op: 'insert', row: { id: 'l1' } }, 'board'),
    ).toEqual({
      outcomes: [{ kind: 'fold', events: [{ kind: 'list-upsert', row: { id: 'l1' } }] }],
      known: true,
    });
    expect(
      envelopeToOutcomes({ entity: 'list', id: 'l1', op: 'delete' }, 'board').outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'list-delete', id: 'l1' }] }]);
    expect(
      envelopeToOutcomes({ entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' } }, 'board')
        .outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'card-row', row: { id: 'c1' } }] }]);
    expect(
      envelopeToOutcomes(
        { entity: 'card_tag', id: 'j1', op: 'insert', row: { card_id: 'c1', tag_id: 't1' } },
        'board',
      ).outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'card-touch', id: 'c1' }] }]);
    // With the consumer's vocabulary the attach folds as the chip — no read.
    expect(
      envelopeToOutcomes(
        { entity: 'card_tag', id: 'j1', op: 'insert', row: { card_id: 'c1', tag_id: 't1' } },
        'board',
        (tagId) => (tagId === 't1' ? 'bug' : undefined),
      ).outcomes,
    ).toEqual([
      {
        kind: 'fold',
        events: [{ kind: 'card-tag-attach', cardId: 'c1', tag: { id: 't1', name: 'bug' } }],
      },
    ]);
    expect(
      envelopeToOutcomes(
        { entity: 'card_assignee', id: 'a1', op: 'delete', row: { card_id: 'c1', team_id: 'p1' } },
        'board',
      ).outcomes,
    ).toEqual([
      {
        kind: 'fold',
        events: [{ kind: 'card-assignee-set', cardId: 'c1', teamId: 'p1', assigned: false }],
      },
    ]);
    expect(
      envelopeToOutcomes(
        {
          entity: 'card_counter',
          id: 'k1',
          op: 'update',
          row: { card_id: 'c1', comment_count: 2 },
        },
        'board',
      ).outcomes,
    ).toEqual([
      {
        kind: 'fold',
        events: [{ kind: 'card-counter', cardId: 'c1', commentCount: 2, lastCommentAt: null }],
      },
    ]);
    expect(
      envelopeToOutcomes({ entity: 'revision', id: 'b1', op: 'update', rev: 9 }, 'board').outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'revision', value: 9 }] }]);

    // D2's five id-only tables: a notice, row or not.
    for (const entity of [
      'board',
      'board_access',
      'board_team_access',
      'workspace_invite',
      'notification',
    ] as const) {
      expect(envelopeToOutcomes({ entity, id: 'x1', op: 'update' }, 'board').outcomes).toEqual([
        { kind: 'notice', entity, id: 'x1', op: 'update' },
      ]);
      expect(envelopeToOutcomes({ entity, id: 'x1', op: 'update' }, 'workspace').known).toBe(true);
    }

    // The workspace-side full rows: the entity store's writers.
    for (const entity of ['event', 'team', 'workspace', 'workspace_member', 'profile'] as const) {
      const { outcomes, known } = envelopeToOutcomes(
        { entity, id: 'r1', op: 'insert', row: { id: 'r1' } },
        'workspace',
      );
      expect(known).toBe(true);
      expect(outcomes).toEqual([
        { kind: 'row', entity, id: 'r1', op: 'insert', row: { id: 'r1' } },
      ]);
    }

    // tag rides BOTH vocabularies: the fold's chip rewrite and the store row.
    const tag = envelopeToOutcomes(
      { entity: 'tag', id: 't1', op: 'update', row: { id: 't1', name: 'Renamed' } },
      'workspace',
    );
    expect(tag.outcomes).toEqual([
      { kind: 'fold', events: [{ kind: 'tag-upsert', row: { id: 't1', name: 'Renamed' } }] },
      { kind: 'row', entity: 'tag', id: 't1', op: 'update', row: { id: 't1', name: 'Renamed' } },
    ]);

    // team_member is the split case: a board page resyncs, the roster ingests.
    const roster = envelopeToOutcomes(
      { entity: 'team_member', id: 'tm1', op: 'update', row: { team_id: 't1', user_id: 'u1' } },
      'workspace',
    );
    expect(roster.outcomes).toEqual([
      {
        kind: 'row',
        entity: 'team_member',
        id: 'tm1',
        op: 'update',
        row: { team_id: 't1', user_id: 'u1' },
      },
    ]);
    expect(
      envelopeToOutcomes({ entity: 'team_member', id: 'tm1', op: 'update', row: {} }, 'board')
        .outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'resync', trigger: 'access' }] }]);

    // The composite half's full rows (card #290): the chat/comment/timeline
    // surfaces' hub consumes them — row outcomes on the board topic, never
    // fold events, never thrown. A delete ships id-only (0133's tombstone
    // rule) — the row is empty, the hub keys on the id.
    for (const entity of ['board_message', 'card_comment'] as const) {
      const { outcomes, known } = envelopeToOutcomes(
        { entity, id: 'm1', op: 'insert', row: { id: 'm1', user_id: 'u1' } },
        'board',
      );
      expect(known).toBe(true);
      expect(outcomes).toEqual([
        { kind: 'row', entity, id: 'm1', op: 'insert', row: { id: 'm1', user_id: 'u1' } },
      ]);
      const gone = envelopeToOutcomes({ entity, id: 'm1', op: 'delete' }, 'board');
      expect(gone.known).toBe(true);
      expect(gone.outcomes).toEqual([{ kind: 'row', entity, id: 'm1', op: 'delete', row: {} }]);
    }

    // The D6 feed-changed notice: id-less, a ping with no read.
    expect(envelopeToOutcomes({ entity: 'feed', op: 'update' }, 'workspace')).toEqual({
      outcomes: [{ kind: 'feed' }],
      known: true,
    });
  });

  it('counts unknown entities received-but-unfoldable, never thrown', () => {
    const { outcomes, known } = envelopeToOutcomes(
      { entity: 'later_card' as RtEntity, id: 'x', op: 'insert', row: {} },
      'board',
    );
    expect(known).toBe(false);
    expect(outcomes).toEqual([]);
  });
});
