import { flush } from 'solid-js';
import { afterEach, expect, test, vi } from 'vitest';

const server = vi.hoisted(() => ({
  sent: [] as unknown[][],
  answer: [] as ((error: unknown) => void)[],
  revalidate: vi.fn(async () => {}),
}));
vi.mock('@solidjs/router', () => ({ revalidate: server.revalidate }));
vi.mock('./workspaces', () => ({
  saveWorkspaceColour: (_id: string, kind: string, hue: unknown) => {
    server.sent.push([kind, hue]);
    return new Promise<void>((done, fail) =>
      server.answer.push((error) => (error ? fail(error) : done())),
    );
  },
}));

import { NO_FLASH_SCRIPT } from './no-flash-script';
import { chooseColour, hueOf, myHue, rememberColour } from './workspace-colour';

const ws = { id: 'w1', colour: 95, my_colour: null };
const answered = () => vi.waitFor(() => expect(server.answer.length).toBeGreaterThan(0));
afterEach(() => {
  server.sent.length = 0;
  localStorage.clear();
  document.documentElement.removeAttribute('style');
  history.replaceState(null, '', '/');
});

test('your own colour wins over the default, and nothing follows it', () => {
  expect(hueOf(ws)).toBe(95);
  expect(hueOf({ ...ws, my_colour: 0 })).toBe(0);
  expect(myHue(ws)).toBeNull();
  // A list saved for offline before colours existed.
  expect(hueOf({ id: 'old' } as never)).toBe(95);
});

test('a pick shows at once, and only the last of several is sent after the first', async () => {
  const saves = [235, 300, 28].map((hue) => chooseColour('w1', 'mine', hue));
  flush();
  expect(hueOf(ws)).toBe(28);
  await answered();
  server.answer.shift()!(null);
  await answered();
  server.answer.shift()!(null);
  await Promise.all(saves);
  expect(server.sent).toEqual([
    ['mine', 235],
    ['mine', 28],
  ]);
});

test('a refused default goes back to what it was', async () => {
  const save = chooseColour('w1', 'default', 170);
  flush();
  expect(hueOf(ws)).toBe(170);
  await answered();
  server.answer.shift()!(new Error('owners only'));
  await expect(save).rejects.toThrow('owners only');
  flush();
  expect(hueOf(ws)).toBe(95);
});

test('the script before the first paint uses the colour kept for that workspace only', () => {
  const run = () => new Function(NO_FLASH_SCRIPT)();
  const hue = () => document.documentElement.style.getPropertyValue('--orb-hue');
  window.matchMedia ??= (() => ({ matches: false })) as never;
  rememberColour('w1', 235);
  history.replaceState(null, '', '/w/w2/b/x');
  run();
  expect(hue()).toBe('');
  history.replaceState(null, '', '/w/w1/b/x');
  run();
  expect(hue()).toBe('235');
});
