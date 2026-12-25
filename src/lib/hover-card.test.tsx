import { createRoot, flush } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createHoverCard, type HoverTarget } from './hover-card';

const at = (id: string, top: number): HoverTarget => ({
  kind: 'user',
  id,
  rect: new DOMRect(0, top, 100, 20),
});
const move = (x: number, y: number, target: Element = document.body) =>
  target.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
const wait = (ms: number) => {
  vi.advanceTimersByTime(ms);
  flush();
};

let ui: ReturnType<typeof createHoverCard>;
let stop: () => void;
const card = document.createElement('a');
beforeEach(() => {
  vi.useFakeTimers();
  document.body.append(card);
  createRoot((dispose) => {
    stop = dispose;
    ui = createHoverCard();
    ui.cardRef(card);
  });
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

const open = () => {
  ui.setHover(at('mia', 0));
  wait(200);
  expect(ui.hover()?.id).toBe('mia');
};

it('closes when the pointer is gone, wherever it went', () => {
  open();
  move(500, 500);
  wait(250);
  expect(ui.hover()).toBeNull();
});

it('stays while the pointer goes to the card and rests on it', () => {
  open();
  move(50, 24);
  wait(150);
  move(50, 60, card);
  wait(5000);
  expect(ui.hover()?.id).toBe('mia');
  move(500, 500);
  wait(250);
  expect(ui.hover()).toBeNull();
});

it('a name passed over on the way to the card does not take over', () => {
  open();
  ui.setHover(at('adam', 30));
  move(50, 35);
  wait(100);
  move(50, 60, card);
  wait(5000);
  expect(ui.hover()?.id).toBe('mia');
});

it('a quick pass opens nothing, and another name takes over', () => {
  ui.setHover(at('mia', 0));
  wait(50);
  move(500, 500);
  wait(1000);
  expect(ui.hover()).toBeNull();

  open();
  ui.setHover(at('adam', 30));
  move(50, 35);
  wait(200);
  expect(ui.hover()?.id).toBe('adam');
});

it('goes at once on a click, Escape or scrolling the page', () => {
  const ways = [
    () => ui.setHover(null),
    () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
    () => document.body.dispatchEvent(new Event('scroll')),
  ];
  for (const way of ways) {
    open();
    way();
    flush();
    expect(ui.hover()).toBeNull();
  }
});
