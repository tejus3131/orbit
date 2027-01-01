// A person with Orbit in front of them gets no push on any device (0189).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const rows: Record<string, unknown[]> = {};
vi.mock('./events', () => ({ sendEvents: () => {} }));
vi.mock('./supabase', () => ({
  createSupabaseServiceClient: () => ({
    from: (table: string) => {
      const answer = Promise.resolve({ data: rows[table] ?? [], count: 1 });
      const query: object = new Proxy(answer, {
        get: (_, name) => (name === 'then' ? answer.then.bind(answer) : () => query),
      });
      return query;
    },
  }),
}));

import { pushToUsers } from './push';

const PAYLOAD = { title: 'Hi', body: '', url: '/home', tag: 't' };

beforeEach(() => {
  process.env.VAPID_PUBLIC_KEY = 'x';
  process.env.VAPID_PRIVATE_KEY = 'y';
});
afterEach(() => {
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  for (const table of Object.keys(rows)) delete rows[table];
});

it('stays quiet while a page is in front, on whatever device', async () => {
  rows.pages_in_front = [{ account_id: 'mia' }];
  expect(await pushToUsers(['mia'], PAYLOAD)).toBe('quiet');
});

it('goes on for the others, and for the test from the settings', async () => {
  expect(await pushToUsers(['mia'], PAYLOAD)).toBe('nowhere');
  rows.pages_in_front = [{ account_id: 'mia' }];
  expect(await pushToUsers(['mia'], { ...PAYLOAD, always: true })).toBe('nowhere');
});
