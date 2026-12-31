import { afterEach, expect, it, vi } from 'vitest';

import { showUnread } from './unread-mark';

afterEach(() => {
  document.head.innerHTML = '';
  vi.unstubAllGlobals();
});

it('marks the tab and the app while something is unread, and clears both', () => {
  document.head.innerHTML = '<link rel="icon" href="/favicon.ico?v=2">';
  const set = vi.fn(() => Promise.reject(new Error('not allowed')));
  const clear = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { setAppBadge: set, clearAppBadge: clear });
  const href = () => document.querySelector('link')!.getAttribute('href');

  showUnread(3);
  expect(href()).toMatch(/tab-new\.png/);
  expect(set).toHaveBeenCalledWith(3);

  showUnread(0);
  expect(href()).toMatch(/favicon\.ico/);
  expect(clear).toHaveBeenCalled();
});

it('a browser without app badges still marks the tab', () => {
  document.head.innerHTML = '<link rel="icon" href="/favicon.ico?v=2">';
  vi.stubGlobal('navigator', {});
  showUnread(1);
  expect(document.querySelector('link')!.getAttribute('href')).toMatch(/tab-new\.png/);
});
