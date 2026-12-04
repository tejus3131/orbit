// The shell route's contract: `/_shell` answers the build's precache
// document on reads (the URL the service worker installs and the
// navigation fallback serve — scripts/emit-sw.mjs), passes everything
// else downstream, refuses writes, and degrades to the chain's own
// answer wherever the document cannot be read (dev has no build output;
// workerd has no filesystem — the asset layer answers there instead).
import { describe, expect, it, vi } from 'vitest';

const readFile = vi.fn();

vi.mock('node:fs/promises', () => ({ readFile: (...args: unknown[]) => readFile(...args) }));

const { shellRoute } = await import('./shell');

async function run(path: string, init: { method?: string } = {}) {
  const request = new Request(`https://orbit.test${path}`, { method: init.method ?? 'GET' });
  const downstream = new Response('downstream');
  const next = vi.fn(() => Promise.resolve(downstream));
  const event = { request } as unknown as Parameters<typeof shellRoute>[0];
  const response = await shellRoute(event, next);
  return { response, passed: response === downstream, next };
}

describe('shellRoute', () => {
  it('serves the shell document on GET /_shell with document headers', async () => {
    readFile.mockResolvedValueOnce('<html>shell</html>');
    const { response, passed, next } = await run('/_shell');
    expect(passed).toBe(false);
    expect(next).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toContain('must-revalidate');
    expect(await response.text()).toBe('<html>shell</html>');
  });

  it('answers HEAD too (the SW and health probes may ask)', async () => {
    readFile.mockResolvedValueOnce('<html>shell</html>');
    const { response } = await run('/_shell', { method: 'HEAD' });
    expect(response.status).toBe(200);
  });

  it('refuses writes — the shell is a read-only document', async () => {
    const { response } = await run('/_shell', { method: 'POST' });
    expect(response.status).toBe(405);
  });

  it('passes other paths through without touching the file', async () => {
    const { passed, next } = await run('/sign-in');
    expect(passed).toBe(true);
    expect(next).toHaveBeenCalledOnce();
    expect(readFile).not.toHaveBeenCalled();
  });

  it('falls through when the document cannot be read (dev, workerd)', async () => {
    readFile.mockRejectedValueOnce(new Error('no filesystem'));
    const { passed } = await run('/_shell');
    expect(passed).toBe(true);
  });
});
