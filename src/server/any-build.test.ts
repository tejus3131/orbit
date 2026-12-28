import { describe, expect, it, vi } from 'vitest';

import { anyBuild } from './any-build';

const run = async (headers: Record<string, string>) => {
  const event = {
    request: new Request('https://x.test/_server/data/writeStatus-28a8ecf8', {
      method: 'POST',
      headers,
      body: '["🌴"]',
    }),
  };
  const next = vi.fn(() => new Response());
  await anyBuild(event as never, next as never);
  expect(next).toHaveBeenCalledOnce();
  return event.request;
};

describe('a write from another build', () => {
  it('loses the build stamp and nothing else', async () => {
    const request = await run({ 'X-Server-Function-Build': 'old', Cookie: 'a=1', Origin: 'o' });
    expect(request.headers.has('X-Server-Function-Build')).toBe(false);
    expect(request.headers.get('origin')).toBe('o');
    expect(request.method).toBe('POST');
    expect(await request.text()).toBe('["🌴"]');
  });

  it('is left alone when it has none', async () => {
    const request = await run({ 'Content-Type': 'application/json' });
    expect(request.headers.get('content-type')).toBe('application/json');
  });
});
