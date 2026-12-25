// Quick clicks, a failing save and another device must all end on one theme.
import { flush } from 'solid-js';
import { beforeEach, expect, it, vi } from 'vitest';

const saveTheme = vi.hoisted(() => vi.fn());
vi.mock('./theme', async (original) => ({ ...(await original<object>()), saveTheme }));
vi.mock('@solidjs/router', () => ({ revalidate: vi.fn() }));

import { chooseTheme, followAccount, themeChoice } from './theme-choice';

const dark = () => document.documentElement.classList.contains('dark');
const now = () => {
  flush();
  return themeChoice(null);
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  saveTheme.mockReset().mockResolvedValue(true);
  followAccount('light');
});

it('shows every click at once and saves only the last one wanted', async () => {
  let landed!: () => void;
  saveTheme.mockReturnValueOnce(new Promise<void>((resolve) => (landed = resolve)));
  const first = chooseTheme('dark');
  expect([now(), dark()]).toEqual(['dark', true]);
  void chooseTheme('system');
  const last = chooseTheme('light');
  expect([now(), dark()]).toEqual(['light', false]);
  landed();
  await Promise.all([first, last]);
  expect(saveTheme.mock.calls.flat()).toEqual(['dark', 'light']);
  expect(now()).toBe('light');
});

it('goes back when the account cannot be reached, and works again after', async () => {
  saveTheme.mockRejectedValueOnce(new Error('offline'));
  await expect(chooseTheme('dark')).rejects.toThrow('offline');
  expect([now(), dark()]).toEqual(['light', false]);
  await chooseTheme('dark');
  expect(now()).toBe('dark');
});

it('follows another device, but not over a choice on its way', async () => {
  followAccount('dark');
  expect([now(), dark()]).toEqual(['dark', true]);
  const mine = chooseTheme('light');
  followAccount('dark');
  expect(now()).toBe('light');
  await mine;
});

it('follows another tab, which shares the cookie', async () => {
  const tab = new BroadcastChannel('orbit-theme');
  tab.postMessage({ theme: 'dark', saved: false });
  await vi.waitFor(() => expect(now()).toBe('dark'));
  // That tab still saves: the account's older answer does not win.
  followAccount('light');
  expect(now()).toBe('dark');
  tab.postMessage({ theme: 'dark', saved: true });
  await vi.waitFor(() => {
    followAccount('light');
    expect(now()).toBe('light');
  });
  tab.close();
});

it('still listens and saves after choosing what the account already has', async () => {
  await chooseTheme('light');
  followAccount('dark');
  expect(now()).toBe('dark');
  await chooseTheme('light');
  expect(saveTheme.mock.calls.flat()).toEqual(['light', 'light']);
});

it("ends on another tab's click made while this one still saves", async () => {
  let landed!: () => void;
  saveTheme.mockReturnValueOnce(new Promise<void>((resolve) => (landed = resolve)));
  const mine = chooseTheme('dark');
  const tab = new BroadcastChannel('orbit-theme');
  tab.postMessage({ theme: 'light', saved: false });
  await vi.waitFor(() => expect(now()).toBe('light'));
  landed();
  await mine;
  expect(saveTheme.mock.calls.flat()).toEqual(['dark', 'light']);
  expect(now()).toBe('light');
  tab.close();
});
