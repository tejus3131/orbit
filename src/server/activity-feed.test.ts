// The feed's read asks the database for the right rows: your own hand left
// out, your agent's kept, and only kinds the feed can word.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';
import { beforeAll, expect, test, vi } from 'vitest';

const calls: [string, ...unknown[]][] = [];
const table = (name: string) => {
  let single = false;
  const query: object = new Proxy(
    {},
    {
      get: (_, method: string) =>
        method === 'then'
          ? (resolve: (value: unknown) => void) =>
              resolve({ data: single ? { id: 'me' } : [], error: null })
          : (...args: unknown[]) => {
              if (method === 'maybeSingle') single = true;
              calls.push([`${name}.${method}`, ...args]);
              return query;
            },
    },
  );
  return query;
};
const requestScope = new AsyncLocalStorage<RequestEvent>();
beforeAll(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('solid.RequestContext')] = requestScope;
});

vi.mock('./supabase', () => ({
  createSupabaseRequestClient: () => ({ from: table }),
}));
vi.mock('../lib/require-user', () => ({ requireUser: async () => ({ id: 'account' }) }));

test('the feed leaves out your own actions, not your agent’s', async () => {
  const { FEED_KINDS, readWorkspaceActivity } = await import('../lib/activity');
  await requestScope.run(createRequestEvent(new Request('https://orbit.test/w/x')), () =>
    readWorkspaceActivity('00000000-0000-0000-0000-000000000001', 40),
  );
  expect(calls).toContainEqual(['events.or', 'actor_id.is.null,actor_id.neq.me,agent.is.true']);
  expect(calls).toContainEqual(['events.in', 'kind', FEED_KINDS]);
  expect(calls).toContainEqual(['events.lt', 'id', 40]);
});
