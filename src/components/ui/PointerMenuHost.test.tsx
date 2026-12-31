import { fireEvent, render, screen } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@solidjs/router', () => ({ useLocation: () => ({ pathname: '/', search: '' }) }));

import PointerMenuHost from './PointerMenuHost';
import { closePointerMenu, openOnRightClick, pointerMenu, type PointerItem } from './pointer-menu';

const ask = (items: PointerItem[], html = '<p>Words</p>') => {
  const row = document.createElement('div');
  row.innerHTML = html;
  row.addEventListener('contextmenu', (event) =>
    openOnRightClick(event, { label: 'This card', from: row, items: () => items }),
  );
  document.body.append(row);
  return row;
};
const rightClick = (el: Element, more: MouseEventInit = {}) => {
  fireEvent.pointerDown(el, { button: 2 });
  const stopped = !fireEvent.contextMenu(el, { button: 2, ...more });
  flush();
  return stopped;
};

beforeEach(() => {
  render(() => <PointerMenuHost />);
});
afterEach(() => {
  closePointerMenu();
  flush();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the menu at the pointer', () => {
  it('does what is chosen, and closes', () => {
    const onSelect = vi.fn();
    const row = ask([{ label: 'Open', onSelect }]);
    expect(rightClick(row.firstElementChild!)).toBe(true);
    fireEvent.click(screen.getByText('Open'));
    flush();
    expect(onSelect).toHaveBeenCalledOnce();
    expect(pointerMenu()).toBeNull();
  });

  it('opens a group in its place, and goes back', () => {
    const onSelect = vi.fn();
    const row = ask([
      {
        label: 'Assign',
        items: () => [{ label: 'Mia', checked: false, keepOpen: true, onSelect }],
      },
    ]);
    rightClick(row);
    fireEvent.click(screen.getByText('Assign'));
    flush();
    fireEvent.click(screen.getByText('Mia'));
    flush();
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.getByText('Mia')).toBeTruthy();
    fireEvent.keyDown(screen.getByText('Mia'), { key: 'Escape' });
    flush();
    expect(screen.queryByText('Mia')).toBeNull();
    expect(screen.getByText('Assign')).toBeTruthy();
  });

  it("leaves the browser's own menu where that one is useful", () => {
    const items = [{ label: 'Open', onSelect: () => {} }];
    expect(rightClick(ask(items, '<a href="https://a.test">a</a>').querySelector('a')!)).toBe(
      false,
    );
    expect(rightClick(ask(items, '<textarea></textarea>').querySelector('textarea')!)).toBe(false);
    expect(rightClick(ask(items), { shiftKey: true })).toBe(false);
    expect(rightClick(ask([]))).toBe(false);
    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => 'some',
      removeAllRanges: () => {},
    } as unknown as Selection);
    expect(rightClick(ask(items))).toBe(false);
  });
});

describe('a web link in written text', () => {
  const link = (html: string) => {
    const box = document.createElement('div');
    box.innerHTML = html;
    document.body.append(box);
    // Keeps jsdom from navigating.
    box.addEventListener('click', (event) => event.preventDefault());
    return box.querySelector('a')!;
  };
  it('asks first, and opens a new tab', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.click(link('<p class="prose-card"><a href="https://a.test/x">words</a></p>'));
    flush();
    expect(screen.getByText('https://a.test/x')).toBeTruthy();
    fireEvent.click(screen.getByText('Open in a new tab'));
    expect(open).toHaveBeenCalledWith('https://a.test/x', '_blank', 'noopener,noreferrer');
  });
  it('leaves alone: Ctrl, our own pages, and links elsewhere', () => {
    fireEvent.click(link('<p class="prose-card"><a href="https://a.test/x">w</a></p>'), {
      ctrlKey: true,
    });
    fireEvent.click(link('<p class="prose-card"><a href="/b/1">w</a></p>'));
    fireEvent.click(link('<p><a href="https://a.test/x">w</a></p>'));
    flush();
    expect(pointerMenu()).toBeNull();
  });
});
