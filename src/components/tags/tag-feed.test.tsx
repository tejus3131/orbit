// The feed's live source since #296 is the rt v2 D6 ping alone: the v1
// postgres_changes channel is gone, so a mount opens no realtime channel
// and each ping bump re-reads the loaded window (debounced).
import { describe, expect, it, vi } from 'vitest';
import { render } from '@solidjs/testing-library';
import { createSignal, flush } from 'solid-js';

const ctl = vi.hoisted(() => ({ channels: [] as string[], reads: 0 }));

vi.mock('../../lib/supabase-client', () => {
  const channel = (name: string) => {
    ctl.channels.push(name);
    const ch = { on: () => ch, subscribe: () => ch };
    return ch;
  };
  return {
    browserClient: () => ({ channel, removeChannel: async () => undefined }),
    realtimeAuthToken: async () => 'tok',
  };
});

vi.mock('../../lib/tags', () => ({
  getTagEvents: vi.fn(async () => {
    ctl.reads++;
    return [];
  }),
  pageSlices: (n: number) => [{ offset: 0, limit: n }],
}));

const { createTagFeed } = await import('./tag-feed');

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function mountFeed(ping: () => number) {
  let mounts = 0;
  function Page() {
    mounts++;
    createTagFeed({
      tagId: () => 'tag-1',
      tag: () => null,
      offline: () => false,
      feedPing: ping,
    });
    return <p>feed</p>;
  }
  const utils = render(() => <Page />);
  return { ...utils, mounts: () => mounts };
}

describe('createTagFeed live source', () => {
  it('opens no realtime channel: the v2 ping is the only live source', async () => {
    ctl.channels = [];
    const h = mountFeed(() => 0);
    await settle();
    flush();
    expect(h.mounts()).toBe(1);
    expect(ctl.channels).toEqual([]);
    h.unmount();
  });

  it('re-reads the loaded window when the ping advances', async () => {
    ctl.reads = 0;
    const [ping, setPing] = createSignal(0);
    const h = mountFeed(ping);
    await settle();
    flush();
    const before = ctl.reads;
    setPing(1);
    flush();
    // the ping refresh is debounced at 500ms
    await new Promise((resolve) => setTimeout(resolve, 550));
    flush();
    expect(ctl.reads).toBeGreaterThan(before);
    h.unmount();
  });
});
