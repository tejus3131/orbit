// The service worker's half of a push, on a stand-in for the browser: a headless
// one shows no notifications.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformWithOxc } from 'vite';
import { beforeAll, describe, expect, it, vi } from 'vitest';

let code = '';
beforeAll(async () => {
  const source = readFileSync('src/sw.ts', 'utf8').replace(/^export \{\};$/m, '');
  code = (
    await transformWithOxc(source.replace(/'__FD_PRECA[A-Z_]*'/g, "'[]'"), 'sw.ts')
  ).code.replace(/^export \{\s*\};?$/m, '');
});

const CHROME = 'Mozilla/5.0 Chrome/140.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/18.0 Safari/604.1';

/** A worker with these windows open. */
function worker({ windows = [], agent = CHROME } = {}) {
  const on = {};
  const shown = vi.fn(async () => {});
  const opened = vi.fn(async () => null);
  const badge = vi.fn(async () => {});
  const self = {
    addEventListener: (name, run) => (on[name] = run),
    location: { origin: 'https://orbit.test', href: 'https://orbit.test/sw.js' },
    registration: { showNotification: shown },
    clients: { matchAll: async () => windows, openWindow: opened },
  };
  runInNewContext(code, {
    self,
    navigator: { userAgent: agent, setAppBadge: badge },
    MessageChannel,
    setTimeout,
    clearTimeout,
    URL,
    caches: {},
    console,
  });
  const fire = async (name, event) => {
    let done;
    on[name]({ ...event, waitUntil: (promise) => (done = promise) });
    await done;
  };
  return {
    shown,
    opened,
    badge,
    push: (payload) => fire('push', { data: { json: () => payload } }),
    press: (url) => fire('notificationclick', { notification: { close() {}, data: { url } } }),
  };
}
const page = (over = {}) => {
  const one = {
    focused: false,
    visibilityState: 'hidden',
    postMessage: vi.fn(),
    navigate: vi.fn(async () => one),
    focus: vi.fn(async () => one),
    ...over,
  };
  return one;
};
const PUSH = {
  title: 'Olivia in #general',
  body: 'hi',
  url: '/w/1/c/2?chat=3',
  tag: '2',
  unread: 4,
};

describe('a push', () => {
  it('is shown with its words, its address and the count, and sounds again', async () => {
    const sw = worker({ windows: [page()] });
    await sw.push(PUSH);
    expect(sw.shown).toHaveBeenCalledWith(
      'Olivia in #general',
      expect.objectContaining({ body: 'hi', tag: '2', renotify: true, data: { url: PUSH.url } }),
    );
    expect(sw.badge).toHaveBeenCalledWith(4);
  });

  it('is left to Orbit when it is in front, but never on an iPhone', async () => {
    const windows = [page({ focused: true, visibilityState: 'visible' })];
    const chrome = worker({ windows });
    await chrome.push(PUSH);
    expect(chrome.shown).not.toHaveBeenCalled();
    await chrome.push({ ...PUSH, always: true });
    expect(chrome.shown).toHaveBeenCalledTimes(1);
    const iphone = worker({ windows, agent: IPHONE });
    await iphone.push(PUSH);
    expect(iphone.shown).toHaveBeenCalledTimes(1);
  });
});

describe('a press on it', () => {
  it('goes there in the open window when that answers', async () => {
    const open = page({ postMessage: vi.fn((_said, [port]) => port.postMessage('gone')) });
    const sw = worker({ windows: [open] });
    await sw.press(PUSH.url);
    expect(open.postMessage.mock.calls[0][0]).toEqual({ type: 'orbit-navigate', url: PUSH.url });
    expect(open.navigate).not.toHaveBeenCalled();
    expect(sw.opened).not.toHaveBeenCalled();
  });

  it('sends a window that does not answer there, and opens one when there is none', async () => {
    const asleep = page();
    await worker({ windows: [asleep] }).press(PUSH.url);
    const address = 'https://orbit.test/w/1/c/2?chat=3&utm_source=push';
    expect(asleep.navigate).toHaveBeenCalledWith(address);
    const sw = worker();
    await sw.press(PUSH.url);
    expect(sw.opened).toHaveBeenCalledWith(address);
  });
});
