import type { APIEvent } from 'filesystem-routing/api';
import { beforeEach, expect, it, vi } from 'vitest';

const sendEvents = vi.hoisted(() => vi.fn());
vi.mock('../../server/events', () => ({ sendEvents }));

import { POST } from './interest';

const press = async (closedCountry?: string) =>
  (await POST({
    locals: { closedCountry },
    request: new Request('https://orbit.test/api/interest', { method: 'POST' }),
  } as unknown as APIEvent)) as Response;

beforeEach(() => sendEvents.mockClear());

it('counts the country, and nothing else', async () => {
  const answer = await press('DE');
  expect(sendEvents).toHaveBeenCalledWith([
    { event: 'country_wanted', properties: { country: 'DE' } },
  ]);
  expect([answer.status, answer.headers.get('location')]).toEqual([303, '/?wish=counted']);
});

it('counts nothing where Orbit is open', async () => {
  expect((await press()).headers.get('location')).toBe('/');
  expect(sendEvents).not.toHaveBeenCalled();
});
