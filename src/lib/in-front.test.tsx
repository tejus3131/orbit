import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('virtual:solid-env/client', () => ({
  env: { VITE_SUPABASE_URL: 'https://db.test', VITE_SUPABASE_PUBLISHABLE_KEY: 'public' },
}));
vi.mock('./supabase-client', () => ({
  browserClient: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'token' } } }) },
  }),
}));

import { tellInFront } from './in-front';

describe('telling the server that Orbit is in front', () => {
  const said: boolean[] = [];
  let focused = true;
  let stop: () => void;
  beforeEach(async () => {
    vi.useFakeTimers();
    said.length = 0;
    focused = true;
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        said.push((JSON.parse(String(init.body)) as { p_here: boolean }).p_here);
        return new Response();
      }),
    );
    stop = tellInFront();
    await vi.advanceTimersByTimeAsync(0);
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('says it at once and again while it stays', async () => {
    expect(said).toEqual([true]);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(said).toEqual([true, true]);
  });

  it('takes it back when another window is in front, and says it again on return', async () => {
    focused = false;
    window.dispatchEvent(new Event('blur'));
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toEqual([true, false]);
    focused = true;
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toEqual([true, false, true]);
  });

  it('takes it back when nobody has touched it for minutes', async () => {
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(said.at(-1)).toBe(false);
    document.dispatchEvent(new Event('keydown'));
    await vi.advanceTimersByTimeAsync(0);
    expect(said.at(-1)).toBe(true);
  });
});
