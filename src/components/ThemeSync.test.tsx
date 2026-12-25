// The watch for changes from other devices must outlive every read of the
// profile: each notice reads it again.
import { render } from '@solidjs/web';
import { createSignal, flush } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';

import type { MeProfile } from '../lib/auth';

const watch = vi.hoisted(() => ({ create: vi.fn(), dispose: vi.fn(), revalidate: vi.fn() }));
vi.mock('@solidjs/router', () => ({ revalidate: watch.revalidate }));
vi.mock('../lib/supabase-client', () => ({ browserClient: () => ({}) }));
vi.mock('../lib/rt/user-watch', () => ({
  createUserWatch: (...args: unknown[]) => {
    watch.create(...args);
    return { sync: () => {}, dispose: watch.dispose };
  },
}));

import { ThemeSync } from './ThemeSync';

afterEach(() => vi.unstubAllGlobals());

it('keeps one watch while the profile is read again', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const profile = (theme: string) => ({ id: 'me', theme }) as MeProfile;
  const [me, setMe] = createSignal<MeProfile | null>(null);
  const stop = render(() => <ThemeSync me={me} />, document.createElement('div'));
  setMe(profile('light'));
  flush();
  await vi.waitFor(() => expect(watch.create).toHaveBeenCalledTimes(1));
  setMe(profile('dark'));
  flush();
  setMe(profile('light'));
  flush();
  await new Promise((done) => setTimeout(done, 20));
  expect(watch.dispose).not.toHaveBeenCalled();
  expect(watch.create).toHaveBeenCalledTimes(1);
  stop();
  expect(watch.dispose).toHaveBeenCalledTimes(1);
});
