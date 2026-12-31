import { createRoot, flush } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createHoverCard, hoverTarget, onTheWay } from './hover-card';
import { plainWords } from './hover-detail';

const point = (type: string, target: Element, x: number, y: number, more: object = {}) =>
  target.dispatchEvent(
    Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }), more),
  );
const move = (x: number, y: number, target: Element = document.body) =>
  point('pointermove', target, x, y);
const key = (name: string, target: Element = document.body) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
const wait = (ms: number) => {
  vi.advanceTimersByTime(ms);
  flush();
};

/** Something on the page, `top` pixels down and 20 high. */
function chip(html: string, top: number): HTMLElement {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  const element = holder.firstElementChild as HTMLElement;
  element.getBoundingClientRect = () => new DOMRect(0, top, 100, 20);
  document.body.append(element);
  return element;
}

let ui: ReturnType<typeof createHoverCard>;
let stop: () => void;
let mia: HTMLElement;
let adam: HTMLElement;
let card: HTMLElement;
const aimed = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  aimed.mockClear();
  mia = chip('<a href="/mia" data-user-id="mia" title="Mia">Mia</a>', 0);
  adam = chip('<a href="/adam" data-user-id="adam">Adam</a>', 30);
  card = chip('<div data-hover-card><a href="/go">Open</a><button>Copy</button></div>', 0);
  card.getBoundingClientRect = () => new DOMRect(0, 24, 300, 200);
  createRoot((dispose) => {
    stop = dispose;
    ui = createHoverCard(aimed);
    ui.cardRef(card);
  });
});
afterEach(() => {
  stop();
  document.getSelection()?.removeAllRanges();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const over = (element: HTMLElement, more?: object) => {
  const { top } = element.getBoundingClientRect();
  point('pointerover', element, 50, top + 10, more);
};
const open = () => {
  over(mia);
  wait(300);
  expect(ui.hover()?.id).toBe('mia');
};

it('knows what the pointer is on, and leaves alone what shows itself', () => {
  const found = (html: string) => {
    const element = chip(html, 0);
    const target = hoverTarget(element.querySelector('i') ?? element);
    return target && [target.kind, target.id];
  };
  expect(found('<span data-tag-id="t"><i></i></span>')).toEqual(['tag', 't']);
  expect(found('<span data-card-id="c"></span>')).toEqual(['card', 'c']);
  expect(found('<span data-board-id="b"></span>')).toEqual(['board', 'b']);
  // A chip that names a message, not only its board or card.
  expect(found('<span data-board-id="b" data-message-id="m"></span>')).toEqual(['message', 'm']);
  expect(found('<span data-card-id="c" data-comment-id="m"></span>')).toEqual(['comment', 'm']);
  // A card on its board, a comment in its thread, a list to choose from.
  expect(found('<article data-card data-card-id="c"><i></i></article>')).toBeNull();
  expect(found('<li data-comment-id="m"><i></i></li>')).toBeNull();
  expect(found('<div role="menu"><i data-user-id="u"></i></div>')).toBeNull();
});

it('a number means a card of the board it was written on', () => {
  const cited = chip('<span data-card-ref="12"></span>', 0);
  window.history.replaceState(null, '', '/w/one/people');
  expect(hoverTarget(cited)).toBeNull();
  window.history.replaceState(null, '', '/w/one/b/roadmap');
  expect(hoverTarget(cited)).toMatchObject({ kind: 'card', id: '12', boardId: 'roadmap' });
  window.history.replaceState(null, '', '/');
});

it('closes when the pointer is gone, wherever it went', () => {
  open();
  move(500, 500);
  wait(250);
  expect(ui.hover()).toBeNull();
});

it('stays while the pointer goes to the card and rests on it', () => {
  open();
  move(50, 22);
  wait(150);
  move(50, 60, card);
  wait(5000);
  expect(ui.hover()?.id).toBe('mia');
  move(500, 500);
  wait(250);
  expect(ui.hover()).toBeNull();
});

it('a slow, slanted way to the card counts as on the way', () => {
  const below = new DOMRect(0, 100, 300, 200);
  expect(onTheWay({ x: 50, y: 10 }, { x: 120, y: 60 }, below)).toBe(true);
  expect(onTheWay({ x: 50, y: 10 }, { x: 400, y: 20 }, below)).toBe(false);
  expect(onTheWay({ x: 50, y: 400 }, { x: 60, y: 350 }, below)).toBe(true);
  expect(onTheWay({ x: 50, y: 400 }, { x: 60, y: 450 }, below)).toBe(false);
});

it('a name passed over on the way to the card does not take over', () => {
  open();
  over(adam);
  move(50, 35);
  wait(100);
  move(50, 60, card);
  wait(5000);
  expect(ui.hover()?.id).toBe('mia');
});

it('a quick pass opens and reads nothing, and another name takes over', () => {
  over(mia);
  wait(50);
  move(500, 500);
  wait(1000);
  expect(ui.hover()).toBeNull();
  expect(aimed).not.toHaveBeenCalled();

  open();
  expect(aimed).toHaveBeenCalledTimes(1);
  over(adam);
  move(50, 45);
  wait(300);
  expect(ui.hover()?.id).toBe('adam');
});

it('goes at once on a press outside, Escape, or when its name scrolls away', () => {
  const ways = [
    () => point('pointerdown', document.body, 500, 500),
    () => key('Escape'),
    () => {
      mia.getBoundingClientRect = () => new DOMRect(0, -40, 100, 20);
      document.body.dispatchEvent(new Event('scroll'));
      mia.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
    },
  ];
  for (const way of ways) {
    open();
    way();
    flush();
    expect(ui.hover()).toBeNull();
  }
  // Something else on the page scrolls: the name is still there.
  open();
  document.body.dispatchEvent(new Event('scroll'));
  flush();
  expect(ui.hover()?.id).toBe('mia');
});

it('stays while text in it is selected or the focus is in it', () => {
  open();
  document.getSelection()!.selectAllChildren(card);
  move(500, 500);
  wait(5000);
  expect(ui.hover()?.id).toBe('mia');
  document.getSelection()!.removeAllRanges();
  card.querySelector('button')!.focus();
  move(501, 500);
  wait(5000);
  expect(ui.hover()?.id).toBe('mia');
  card.querySelector('button')!.blur();
  move(502, 500);
  wait(250);
  expect(ui.hover()).toBeNull();
});

it('a finger and a drag open nothing', () => {
  over(mia, { pointerType: 'touch' });
  wait(1000);
  expect(ui.hover()).toBeNull();
  mia.dispatchEvent(new MouseEvent('pointerover', { buttons: 1, bubbles: true }));
  wait(1000);
  expect(ui.hover()).toBeNull();
});

it('opens for the keyboard, goes into the card and back', () => {
  // The focus came here without Tab: nobody asked.
  mia.focus();
  wait(1000);
  expect(ui.hover()).toBeNull();
  mia.blur();

  key('Tab');
  mia.focus();
  wait(300);
  expect(ui.hover()?.id).toBe('mia');
  expect(ui.byKeyboard()).toBe(true);
  // A pointer that happens to move does not close it.
  move(500, 500);
  wait(1000);
  expect(ui.hover()?.id).toBe('mia');

  key('ArrowDown', mia);
  expect(document.activeElement).toBe(card.querySelector('a'));
  key('Escape', document.activeElement!);
  flush();
  expect(ui.hover()).toBeNull();
  expect(document.activeElement).toBe(mia);
});

it('the browser hint is off while the card is open', () => {
  open();
  expect(mia.title).toBe('');
  key('Escape');
  expect(mia.title).toBe('Mia');
});

it('a chip in text answers to Enter', () => {
  const link = chip('<span role="link" tabindex="0" data-tag-id="t">#t</span>', 0);
  const clicked = vi.fn();
  link.addEventListener('click', clicked);
  key('Enter', link);
  expect(clicked).toHaveBeenCalledTimes(1);
});

it('a message reads as its words', () => {
  expect(plainWords('**Hi** [Mia](team:1), see [Road&#91;1&#93;](board:2)\n\n- one\n- `two`')).toBe(
    'Hi @Mia, see Road[1]\none\ntwo',
  );
});
