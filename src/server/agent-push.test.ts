// @vitest-environment node
// An agent's notices leave after its call, in the words the bell uses, and a
// failing push never touches the agent's answer.
import { createRequestEvent } from '@solidjs/web';
import type { APIEvent } from 'filesystem-routing/api';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { rpc, pushToUsers, keysReady } = vi.hoisted(() => ({
  rpc: vi.fn(),
  pushToUsers: vi.fn(async () => {}),
  keysReady: vi.fn(() => true),
}));
vi.mock('./push', () => ({ pushToUsers, keysReady }));
vi.mock('./supabase', () => {
  const rows: Record<string, object> = {
    boards: { name: 'Roadmap' },
    cards: { number: 12, title: 'Release' },
    accounts: { display_name: 'Priya' },
  };
  const from = (table: string) => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: rows[table] }) }) }),
  });
  return {
    createSupabaseServiceClient: () => ({ rpc, from }),
    createSupabaseRequestClient: () => ({ from }),
  };
});
import { forwardMcp } from './mcp-proxy';

const row = {
  user_id: 'u1',
  kind: 'waiting',
  card_id: 'c1',
  board_id: 'b1',
  actor_id: 'u1',
  subject_id: null,
  subject_team_id: null,
  href: null,
  body: 'Ship it?',
};
const call = (method = 'POST') =>
  forwardMcp(
    createRequestEvent(
      new Request('https://orbit.test/api/mcp', {
        method,
        ...(method === 'POST' && { body: '{}' }),
      }),
    ) as unknown as APIEvent,
    '',
  );

beforeEach(() => {
  process.env.SUPABASE_URL = 'https://abcdefgh.supabase.co';
  vi.stubGlobal('fetch', async () => new Response('{"ok":true}'));
  rpc.mockResolvedValue({ data: [], error: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('tells the person their agent waits, and others whose agent it is', async () => {
  rpc.mockResolvedValue({ data: [row, { ...row, user_id: 'u2' }], error: null });
  await call();
  await vi.waitFor(() => expect(pushToUsers).toHaveBeenCalledTimes(2));
  expect(pushToUsers).toHaveBeenCalledWith(['u1'], {
    title: 'Your agent needs you on #12',
    body: 'Ship it?',
    url: '/b/b1?card=c1',
    tag: 'c1',
  });
  expect(pushToUsers).toHaveBeenCalledWith(
    ['u2'],
    expect.objectContaining({ title: 'Priya’s agent needs you on #12' }),
  );
});

it('the agent gets its answer when the push cannot be sent', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  rpc.mockRejectedValue(new Error('down'));
  expect(await (await call()).text()).toBe('{"ok":true}');
});

it('asks for nothing without push keys, or for a call that writes nothing', async () => {
  await call('GET');
  keysReady.mockReturnValueOnce(false);
  await call();
  expect(rpc).not.toHaveBeenCalled();
});
