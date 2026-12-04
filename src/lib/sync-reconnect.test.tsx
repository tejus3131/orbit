// #260's engine half: a source opened while the network was down —
// one that NEVER delivered a value, whose wire never even reported
// 'closed' (it sits 'connecting', retrying) — is pulled again the
// moment connectivity returns. #254 only re-pulled sources the wire had
// marked 'offline'; a surface first opened with nothing saved is just
// as dead, and without the re-pull its "needs a connection" face would
// persist until a manual reload. The verdict source is mocked so the
// test drives the transition itself (use-offline.test.ts's pattern).
import { describe, expect, it, vi } from 'vitest';
import { createRoot, flush } from 'solid-js';

const state = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let verdict: 'online' | 'degraded' | 'offline' = 'online';
  return {
    listeners,
    set(next: 'online' | 'degraded' | 'offline') {
      verdict = next;
      for (const listener of listeners) listener();
    },
    get: () => verdict,
  };
});

vi.mock('./offline-state', async (importOriginal) => {
  // Spread the real module: errors/network reads `isOnline` from it too,
  // and only the verdict + its subscription are this test's controls.
  const actual = await importOriginal<typeof import('./offline-state')>();
  return {
    ...actual,
    connectivity: () => state.get(),
    onConnectivityChange: (listener: () => void) => {
      state.listeners.add(listener);
      return () => state.listeners.delete(listener);
    },
  };
});

import { createEngine } from './sync';
import { mergeChatRows, type ChatRow } from './chat-rows';

type ChatSnapshot = { list: ChatRow[] };

const EMPTY: ChatSnapshot = { list: [] };

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

const row = (id: string): ChatRow => ({
  id,
  body: 'hello',
  author: 'Me',
  author_id: 'u1',
  avatar_url: null,
  created_at: '2026-12-02T00:00:00Z',
  edited_at: null,
  client_op: null,
});

describe('#260: reconnect re-pulls a source that never delivered', () => {
  it('opened offline with nothing saved: reconnect loads the history without a reload', async () => {
    // Offline BEFORE the engine exists — the surface opens with the
    // network already down, so its source can never answer.
    state.set('offline');
    let pulls = 0;
    let engine!: ReturnType<typeof createEngine<ChatSnapshot>>;
    const dispose = createRoot((d) => {
      engine = createEngine<ChatSnapshot>({
        // The never-delivering source: a wire still 'connecting' — it
        // neither yields nor reports 'closed', exactly the shape whose
        // re-pull #260 added (#254's wire-closed condition misses it).
        streamSource: () => {
          pulls += 1;
          if (state.get() === 'offline') {
            return (async function* (): AsyncGenerator<ChatSnapshot> {
              await new Promise(() => {});
            })();
          }
          return (async function* (): AsyncGenerator<ChatSnapshot> {
            yield { list: [row('m1')] };
            await new Promise(() => {});
          })();
        },
        key: () => 'b1',
        empty: EMPTY,
        clone: (snapshot) => ({ list: snapshot.list.slice() }),
        merge: (draft, snapshot, keep) => {
          mergeChatRows(draft, snapshot.list, keep);
        },
      });
      return d;
    });
    try {
      engine.view();
      await settle();
      await settle();
      // Nothing on the device and no answer from the wire: the engine
      // stays unresolved — the surface's "needs a connection" face.
      expect(pulls).toBe(1);
      expect(engine.resolved()).toBe(false);
      expect(engine.view().list).toHaveLength(0);

      // Connectivity returns: the generation re-pull fires because the
      // engine never resolved, a FRESH source is pulled and the real
      // history lands — no reload, no remount.
      state.set('online');
      await settle();
      await settle();
      await settle();
      expect(pulls).toBe(2);
      expect(engine.resolved()).toBe(true);
      expect(engine.view().list.map((entry) => entry.id)).toEqual(['m1']);
    } finally {
      dispose();
      state.set('online');
    }
  });
});
