import { describe, expect, it, vi } from 'vitest';

import { forwards } from './forwards';

async function run(url: string, method = 'GET') {
  const next = vi.fn(() => Promise.resolve(new Response('page')));
  const event = {
    request: new Request(`https://orbit.test${url}`, { method }),
  } as unknown as Parameters<typeof forwards>[0];
  return forwards(event, next);
}

describe('addresses already sent in emails', () => {
  it('redirect to the new place with their query', async () => {
    const response = (await run('/w/ws1/members?invited=1')) as Response;
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/w/ws1/people?invited=1');
  });

  it('leave current pages and posts alone', async () => {
    expect(await ((await run('/home')) as Response).text()).toBe('page');
    expect(await ((await run('/profile', 'POST')) as Response).text()).toBe('page');
  });
});
