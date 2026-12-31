import { afterEach, describe, expect, it, vi } from 'vitest';

import { readPreview, type LinksWorker } from './link-preview';

const PAGE = { site: 'A site', title: 'A title', description: 'A line' };
const URL_ = 'https://a.example.com/1';

function world(answer: unknown = PAGE, wait: Record<string, number> = {}) {
  const read = vi.fn(async (_address: string) => answer);
  const rpc = vi.fn(async (_name: string, args: { p_limit: string; p_key: string }) => ({
    data: wait[args.p_limit] ?? 0,
    error: null as unknown,
  }));
  const kept = new Map<string, Response>();
  const shelf = {
    match: async (key: string) => kept.get(key)?.clone(),
    put: async (key: string, value: Response) => void kept.set(key, value),
  };
  return {
    read,
    rpc,
    kept,
    ask: (url: string, worker: LinksWorker | null = { read }) =>
      readPreview(
        url,
        'person-1',
        () => ({ rpc }) as never,
        async () => worker,
        shelf as never,
      ),
  };
}

afterEach(() => vi.useRealTimers());

describe('readPreview', () => {
  it('asks the links Worker once, and counts it for the person and for everybody', async () => {
    const { ask, read, rpc, kept } = world();
    expect(await ask(`${URL_}#part`)).toEqual({ url: URL_, ...PAGE });
    expect(await ask(URL_)).toEqual({ url: URL_, ...PAGE });
    expect(read.mock.calls).toEqual([[URL_]]);
    expect(rpc.mock.calls.map(([, args]) => [args.p_limit, args.p_key])).toEqual([
      ['link_preview', 'person-1'],
      ['link_preview_site', 'all'],
    ]);
    expect([...kept.values()][0]!.headers.get('cache-control')).toBe('max-age=86400');
  });

  it.each(['link_preview', 'link_preview_site'])('opens nothing above %s', async (limit) => {
    const { ask, read, kept } = world(PAGE, { [limit]: 5000 });
    expect(await ask(URL_)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(kept.size).toBe(0);
  });

  it('opens nothing when it cannot be counted', async () => {
    const { ask, read, rpc } = world();
    rpc.mockResolvedValueOnce({ data: 0, error: { message: 'down' } });
    expect(await ask(URL_)).toBeNull();
    rpc.mockRejectedValueOnce(new Error('unreachable'));
    expect(await ask(URL_)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('is a plain link without the links Worker, and counts nothing', async () => {
    const { ask, rpc } = world();
    expect(await ask(URL_, null)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('tries a page that said nothing again soon', async () => {
    const { ask, read, kept } = world(null);
    expect(await ask(URL_)).toBeNull();
    expect([...kept.values()][0]!.headers.get('cache-control')).toBe('max-age=600');
    read.mockRejectedValueOnce(new Error('exceeded its time'));
    expect(await ask('https://b.example.com/')).toBeNull();
  });

  it('does not wait for ever', async () => {
    vi.useFakeTimers();
    const { ask, read } = world();
    read.mockReturnValueOnce(new Promise(() => {}));
    const answer = ask(URL_);
    await vi.advanceTimersByTimeAsync(7000);
    expect(await answer).toBeNull();
  });

  it('takes only the words it knows', async () => {
    const { ask } = world({
      ...PAGE,
      title: 'x'.repeat(9000),
      description: 7,
      image: 'https://t/',
    });
    expect(await ask(URL_)).toEqual({
      url: URL_,
      site: 'A site',
      title: 'x'.repeat(140),
      description: '',
    });
  });

  it.each(['ftp://example.com/', 'nonsense', `https://example.com/${'a'.repeat(2100)}`])(
    'does not ask for %s',
    async (address) => {
      const { ask, read } = world();
      expect(await ask(address)).toBeNull();
      expect(read).not.toHaveBeenCalled();
    },
  );
});
