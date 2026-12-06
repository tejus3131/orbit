// The feed's live-source switch (card #317): the rt_v2_workspace flag is
// an async read, pending on a fresh mount. Read at the tag route's setup
// it threw not-ready on every mount and the route re-ran forever — a
// frozen tab on every client-side navigation into a tag. The hook now
// takes the flag as an accessor and reads it inside a computation.
import { describe, expect, it, vi } from 'vitest';
import { render } from '@solidjs/testing-library';
import { Loading, createMemo, createSignal, flush } from 'solid-js';

const ctl = vi.hoisted(() => ({ channels: [] as string[], removed: 0 }));

vi.mock('../../lib/supabase-client', () => {
  const channel = (name: string) => {
    const ch = {
      on: () => ch,
      subscribe: () => {
        ctl.channels.push(name);
        return ch;
      },
    };
    return ch;
  };
  return {
    browserClient: () => ({
      channel,
      removeChannel: async () => {
        ctl.removed++;
      },
    }),
    realtimeAuthToken: async () => 'tok',
  };
});

vi.mock('../../lib/tags', () => ({
  getTagEvents: vi.fn(async () => []),
  pageSlices: (n: number) => [{ offset: 0, limit: n }],
}));

const { createTagFeed } = await import('./tag-feed');

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** A fresh async flag read, as `useFlags()` gives the route: a cache hit
 *  still answers through a promise, so it is pending at first read. */
function mountFeed(flag: () => Promise<boolean>) {
  let mounts = 0;
  function Page() {
    mounts++;
    if (mounts > 50) throw new Error('the route re-ran without end');
    const flagMemo = createMemo(flag);
    createTagFeed({
      tagId: () => 'tag-1',
      workspaceId: () => 'ws-1',
      tag: () => null,
      offline: () => false,
      feedPing: () => 0,
      pingActive: () => flagMemo() === true,
    });
    return <p>feed</p>;
  }
  const utils = render(() => (
    <Loading fallback={<p>loading</p>}>
      <Page />
    </Loading>
  ));
  return { ...utils, mounts: () => mounts };
}

describe('createTagFeed live source', () => {
  it('mounts once while the flag read is still pending', async () => {
    ctl.channels = [];
    const h = mountFeed(() => Promise.resolve(true));
    await settle();
    flush();
    expect(h.mounts()).toBe(1);
    expect(h.container.textContent).toContain('feed');
    // Flag on: the v2 ping is the live source — no channel of its own.
    expect(ctl.channels).toEqual([]);
    h.unmount();
  });

  it('opens its own channel once the flag lands off', async () => {
    ctl.channels = [];
    const h = mountFeed(() => Promise.resolve(false));
    await settle();
    flush();
    expect(h.mounts()).toBe(1);
    expect(ctl.channels).toEqual(['tag-events:ws-1']);
    h.unmount();
  });

  it('swaps the channel out when the flag flips on', async () => {
    ctl.channels = [];
    ctl.removed = 0;
    const [on, setOn] = createSignal(false);
    const h = render(() => {
      createTagFeed({
        tagId: () => 'tag-1',
        workspaceId: () => 'ws-1',
        tag: () => null,
        offline: () => false,
        feedPing: () => 0,
        pingActive: on,
      });
      return <p>feed</p>;
    });
    await settle();
    flush();
    expect(ctl.channels).toEqual(['tag-events:ws-1']);
    setOn(true);
    flush();
    expect(ctl.removed).toBe(1);
    h.unmount();
  });
});
