// The versioned browser-channel join's unit tests (card #284 part b):
// version-before-join on both scopes, the poll-driven rotate, the
// revoked member (empty version read while holding > 1; the ambiguous
// version-1 probe), and the refused join's one blind rejoin. The client
// is a fake — the module's narrow seam keeps the database out of the
// unit scope, the same way connection.test.tsx does for the data topics.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeChannel } from '@supabase/supabase-js';

import {
  createVersionedChannel,
  versionedTopic,
  type VersionedChannel,
  type VersionedChannelClient,
} from './versioned-channel';

type FakeChannel = {
  topic: string;
  status: ((status: string, err?: Error) => void) | null;
  wired: boolean;
};

function makeClient(versionRow: { version: number } | null = null) {
  const channels: FakeChannel[] = [];
  const removed: FakeChannel[] = [];
  const reads: string[] = [];
  const readFails = { now: false };
  const client: VersionedChannelClient = {
    channel(topic: string) {
      const channel = {
        topic,
        status: null as FakeChannel['status'],
        wired: false,
        on: () => channel,
        subscribe: (callback: (status: string, err?: Error) => void) => {
          channel.status = callback;
          return channel;
        },
        send: async () => 'ok',
      };
      channels.push(channel);
      return channel as unknown as RealtimeChannel;
    },
    removeChannel: async (channel) => {
      removed.push(channel as unknown as FakeChannel);
    },
    from: ((table: string) => ({
      select: () => ({
        // The shared version read: .in(scopes).in(ids).
        in: (_scope: string, [scope]: string[]) => ({
          in: async (_id: string, [scope_id]: string[]) => {
            reads.push(`${table}:${scope}`);
            if (readFails.now) return { data: null, error: new Error('down') };
            return { data: versionRow ? [{ scope, scope_id, ...versionRow }] : [], error: null };
          },
        }),
        eq: (_column: string, value: string) => ({
          maybeSingle: async () => {
            reads.push(`${table}:${value}`);
            return { data: versionRow, error: null };
          },
        }),
      }),
    })) as unknown as VersionedChannelClient['from'],
  };
  return { client, channels, removed, reads, readFails };
}

type Harness = ReturnType<typeof makeClient>;

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const BOARD = '5eed0000-0000-4000-8003-000000000004';
const WORKSPACE = '5eed0000-0000-4000-8001-00000000000a';

function makeChannel(
  harness: Harness,
  over: {
    scope?: 'presence' | 'relay';
    id?: string;
    readVersion?: () => Promise<number | null>;
    probeAccess?: () => Promise<boolean>;
    authToken?: () => Promise<string | null>;
  } = {},
): { vc: VersionedChannel; subscribed: FakeChannel[]; revoked: () => number } {
  const subscribed: FakeChannel[] = [];
  const state = { revoked: 0 };
  const vc = createVersionedChannel({
    scope: over.scope ?? 'presence',
    id: over.id ?? BOARD,
    config: { private: true },
    wire: (channel) => {
      (channel as unknown as FakeChannel).wired = true;
    },
    onSubscribed: (channel) => {
      subscribed.push(channel as unknown as FakeChannel);
    },
    onRevoked: () => {
      state.revoked += 1;
    },
    client: harness.client,
    authToken: over.authToken ?? (async () => 'tok'),
    readVersion: over.readVersion,
    probeAccess: over.probeAccess,
    pollMs: 600_000, // the tests drive poll() directly; the timer never fires
    logContext: 'test channel',
  });
  return { vc, subscribed, revoked: () => state.revoked };
}

let open: VersionedChannel[] = [];
afterEach(() => {
  for (const vc of open) vc.stop();
  open = [];
  vi.restoreAllMocks();
});

beforeEach(() => {
  open = [];
});

describe('the versioned join (D5: version before join)', () => {
  it('the presence join carries the current version in the topic name', async () => {
    const harness = makeClient();
    const { vc } = makeChannel(harness, { readVersion: async () => 3 });
    open.push(vc);
    vc.start();
    await settled();
    expect(harness.channels.map((c) => c.topic)).toEqual([versionedTopic('presence', BOARD, 3)]);
  });

  it('the relay join carries the current version in the topic name', async () => {
    const harness = makeClient();
    const { vc } = makeChannel(harness, {
      scope: 'relay',
      id: WORKSPACE,
      readVersion: async () => 2,
    });
    open.push(vc);
    vc.start();
    await settled();
    expect(harness.channels.map((c) => c.topic)).toEqual([versionedTopic('relay', WORKSPACE, 2)]);
  });

  it('a missing version row joins at version 1 (the coalesce default)', async () => {
    const harness = makeClient();
    const { vc } = makeChannel(harness, { readVersion: async () => null });
    open.push(vc);
    vc.start();
    await settled();
    expect(harness.channels[0]?.topic).toBe(versionedTopic('presence', BOARD, 1));
  });

  it('a signed-out join (no token) creates no channel', async () => {
    const harness = makeClient();
    const { vc } = makeChannel(harness, {
      authToken: async () => null,
      readVersion: async () => 1,
    });
    open.push(vc);
    vc.start();
    await settled();
    expect(harness.channels).toEqual([]);
  });

  it('the default version read answers from realtime_topic_versions', async () => {
    const harness = makeClient({ version: 4 });
    const { vc } = makeChannel(harness, { id: BOARD }); // no injected read
    open.push(vc);
    vc.start();
    await settled();
    expect(harness.reads).toContain('realtime_topic_versions:presence');
    expect(harness.channels[0]?.topic).toBe(versionedTopic('presence', BOARD, 4));
  });

  it('the default probe answers from the scope table (boards for presence)', async () => {
    const harness = makeClient(null); // no version row: the ambiguous case
    const { vc } = makeChannel(harness); // no injected probe
    open.push(vc);
    vc.start();
    await settled();
    harness.channels[0]?.status?.('SUBSCRIBED');
    await vc.poll(); // null read at version 1 → the board probe settles it
    expect(harness.reads).toContain(`boards:${BOARD}`);
  });
});

describe('the rotation poll (the poll is the truth, A4)', () => {
  it('a read that failed is not a removal: the channel stays and asks again', async () => {
    const harness = makeClient({ version: 4 });
    const { vc, revoked } = makeChannel(harness);
    open.push(vc);
    vc.start();
    await settled();
    harness.channels[0]?.status?.('SUBSCRIBED');
    harness.readFails.now = true;
    await vc.poll();
    expect(revoked()).toBe(0);
    expect(vc.current()).not.toBeNull();
  });

  it('a moved version drops the old incarnation and rejoins under the new name', async () => {
    const harness = makeClient();
    let version = 1;
    const { vc, subscribed } = makeChannel(harness, { readVersion: async () => version });
    open.push(vc);
    vc.start();
    await settled();
    harness.channels[0]?.status?.('SUBSCRIBED');

    version = 2; // the removal transaction bumped it
    await vc.poll();
    await settled();

    expect(harness.removed).toHaveLength(1);
    expect(harness.channels.map((c) => c.topic)).toEqual([
      versionedTopic('presence', BOARD, 1),
      versionedTopic('presence', BOARD, 2),
    ]);
    // The new incarnation is wired and starts its own tracking.
    expect(harness.channels[1]?.wired).toBe(true);
    harness.channels[1]?.status?.('SUBSCRIBED');
    await settled();
    expect(subscribed).toHaveLength(2);
  });

  it('an unchanged version keeps the incarnation', async () => {
    const harness = makeClient();
    const { vc } = makeChannel(harness, { readVersion: async () => 1 });
    open.push(vc);
    vc.start();
    await settled();
    await vc.poll();
    expect(harness.removed).toHaveLength(0);
    expect(harness.channels).toHaveLength(1);
  });
});

describe('the removed member (RLS stops answering)', () => {
  it('a null version read while holding > 1 revokes: dropped, never rejoined', async () => {
    const harness = makeClient();
    let version: number | null = 2;
    const { vc, revoked } = makeChannel(harness, { readVersion: async () => version });
    open.push(vc);
    vc.start();
    await settled();
    harness.channels[0]?.status?.('SUBSCRIBED');

    version = null; // the row went RLS-invisible for this user
    await vc.poll();
    await settled();

    expect(harness.removed).toHaveLength(1);
    expect(harness.channels).toHaveLength(1); // no rejoin incarnation
    expect(revoked()).toBe(1);
  });

  it('a null read at version 1 with a live scope row keeps the channel', async () => {
    const harness = makeClient();
    const { vc, revoked } = makeChannel(harness, {
      readVersion: async () => null,
      probeAccess: async () => true, // still a member, no bump yet
    });
    open.push(vc);
    vc.start();
    await settled();
    await vc.poll();
    expect(harness.removed).toHaveLength(0);
    expect(revoked()).toBe(0);
  });

  it('a null read at version 1 with a dead scope row revokes', async () => {
    const harness = makeClient();
    const { vc, revoked } = makeChannel(harness, {
      readVersion: async () => null,
      probeAccess: async () => false, // the board/workspace row is RLS-invisible
    });
    open.push(vc);
    vc.start();
    await settled();
    await vc.poll();
    expect(harness.removed).toHaveLength(1);
    expect(revoked()).toBe(1);
  });
});

describe('the refused join', () => {
  it('one blind rejoin at a FRESH version, then the second failure revokes', async () => {
    const harness = makeClient();
    let version = 1;
    const { vc, revoked } = makeChannel(harness, { readVersion: async () => version });
    open.push(vc);
    vc.start();
    await settled();
    const first = harness.channels[0];
    version = 2; // the rejoin reads a fresh version (rotated past mid-join)
    first?.status?.('CHANNEL_ERROR'); // refused
    await settled();
    await settled();

    expect(harness.channels.map((c) => c.topic)).toEqual([
      versionedTopic('presence', BOARD, 1),
      versionedTopic('presence', BOARD, 2),
    ]);
    harness.channels[1]?.status?.('CHANNEL_ERROR'); // refused again: removed
    await settled();

    expect(revoked()).toBe(1);
    expect(harness.removed).toHaveLength(2);
    expect(harness.channels).toHaveLength(2); // no third incarnation
  });

  it('a refused first join whose version read comes back empty probes before revoking', async () => {
    const harness = makeClient();
    let probe = false; // the scope row is gone: removed
    const { vc, revoked } = makeChannel(harness, {
      readVersion: async () => null,
      probeAccess: async () => probe,
    });
    open.push(vc);
    vc.start();
    await settled();
    harness.channels[0]?.status?.('CHANNEL_ERROR');
    await settled();

    expect(revoked()).toBe(1);
    expect(harness.channels).toHaveLength(1);

    // The mirror case: probe true (no bump yet, just refused) → one blind
    // rejoin at version 1 happens instead.
    const harness2 = makeClient();
    probe = true;
    const { vc: vc2, revoked: revoked2 } = makeChannel(harness2, {
      readVersion: async () => null,
      probeAccess: async () => true,
    });
    open.push(vc2);
    vc2.start();
    await settled();
    harness2.channels[0]?.status?.('CHANNEL_ERROR');
    await settled();
    await settled();

    expect(revoked2()).toBe(0);
    expect(harness2.channels).toHaveLength(2); // the one blind rejoin
  });

  it('stop() removes the channel and the removed channel never rejoins', async () => {
    const harness = makeClient();
    const { vc } = makeChannel(harness, { readVersion: async () => 1 });
    vc.start();
    await settled();
    const live = harness.channels[0];
    vc.stop();
    await settled();
    expect(harness.removed).toContain(live);
    live?.status?.('CHANNEL_ERROR'); // a status from a dead incarnation
    await settled();
    expect(harness.channels).toHaveLength(1);
  });
});
