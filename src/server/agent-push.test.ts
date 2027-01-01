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
    accounts: { display_name: 'Priya', avatar_url: 'https://pictures.test/priya.png' },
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
import { pushNotifications, type NewNotification } from './notify';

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
    title: 'Your agent needs you on #12 Release',
    body: 'Ship it?',
    url: '/b/b1?card=c1',
    tag: 'c1',
    name: 'Priya',
    photo: 'https://pictures.test/priya.png',
  });
  expect(pushToUsers).toHaveBeenCalledWith(
    ['u2'],
    expect.objectContaining({ title: 'Priya’s agent needs you on #12 Release' }),
  );
});

it('says who, where and what was said, for each kind of talk', async () => {
  const talk = '/w/w1/c/77777777-7777-4777-8777-777777777777';
  const rows: [Partial<NewNotification>, string, string][] = [
    [{ kind: 'message', where: '', href: `${talk}?chat=m1` }, 'Priya', talk.slice(8)],
    [
      { kind: 'message', where: 'general', href: `${talk}?chat=m1` },
      'Priya in #general',
      talk.slice(8),
    ],
    [
      { kind: 'mention', where: 'general', href: `${talk}?chat=m1` },
      'Priya mentioned you in #general',
      talk.slice(8),
    ],
    [{ kind: 'reply', where: '', href: `${talk}?chat=m1` }, 'Priya replied to you', talk.slice(8)],
    [{ kind: 'mention', cardId: 'c1', boardId: 'b1' }, 'Priya mentioned you on #12 Release', 'c1'],
    [{ kind: 'chat', cardId: 'c1', boardId: 'b1' }, 'Priya commented on #12 Release', 'c1'],
    [{ kind: 'chat', boardId: 'b1' }, 'Priya in Roadmap', 'b1'],
  ];
  for (const [row, title, tag] of rows) {
    pushToUsers.mockClear();
    await pushNotifications([
      {
        userId: 'u1',
        actorId: 'u2',
        // A picture is its name, and a mention no address.
        body: 'see ![Plan.png](file:1) [Ada](team:77777777-7777-4777-8777-777777777777)',
        ...row,
      } as NewNotification,
    ]);
    expect(pushToUsers).toHaveBeenCalledWith(
      ['u1'],
      expect.objectContaining({ title, tag, body: 'see Plan.png @Ada' }),
    );
  }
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
