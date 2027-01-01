import { fireEvent, render, screen } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@solidjs/router', () => ({ useLocation: () => ({ pathname: '/', search: '' }) }));

import { setTelemetryRuntimeForTests, type TelemetryRuntime } from '../../lib/telemetry';
import PointerMenuHost from './PointerMenuHost';
import { closePointerMenu, openOnRightClick, pointerMenu, type PointerItem } from './pointer-menu';

const ask = (items: PointerItem[], html = '<p>Words</p>') => {
  const row = document.createElement('div');
  row.innerHTML = html;
  row.addEventListener('contextmenu', (event) =>
    openOnRightClick(event, { label: 'This card', on: 'card', from: row, items: () => items }),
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
  setTelemetryRuntimeForTests(null);
  closePointerMenu();
  flush();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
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

  it('opens a group in its place on a phone, and goes back', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const capture = vi.fn();
    setTelemetryRuntimeForTests({ capture } as unknown as TelemetryRuntime);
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
    // The group is counted; whose name it was is not sent.
    expect(capture.mock.calls).toEqual([
      ['menu_used', { on: 'card', item: 'Assign', how: 'right_click' }],
    ]);
    expect(screen.getByText('Mia')).toBeTruthy();
    fireEvent.keyDown(screen.getByText('Mia'), { key: 'Escape' });
    flush();
    expect(screen.queryByText('Mia')).toBeNull();
    expect(screen.getByText('Assign')).toBeTruthy();
  });

  it("leaves the browser's own menu where that one is useful", () => {
    const items = [{ label: 'Open', onSelect: () => {} }];
    expect(rightClick(ask(items, '<textarea></textarea>').querySelector('textarea')!)).toBe(false);
    expect(rightClick(ask(items), { shiftKey: true })).toBe(false);
    expect(rightClick(ask([]))).toBe(false);
  });

  it('puts what is under the pointer first: a link, a file, selected text', () => {
    const items = [{ label: 'Reply', onSelect: () => {} }];
    const labels = () =>
      screen.getAllByRole('menuitem', { hidden: true }).map((el) => el.textContent);
    rightClick(ask(items, '<a href="https://a.test">a</a>').querySelector('a')!);
    expect(labels()).toEqual(['Open in a new tab', 'Copy link', 'Reply']);
    rightClick(ask([], '<a href="/w/1">a</a>').querySelector('a')!);
    expect(labels()).toEqual(['Open', 'Open in a new tab', 'Copy link']);
    const file =
      '<div data-file="1" data-file-name="a.png" data-file-url="https://a.test/1"><img src="https://a.test/1"></div>';
    rightClick(ask(items, file).querySelector('img')!);
    expect(labels()).toEqual(['Open file in a new tab', 'Copy link', 'Download', 'Reply']);
    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => 'some',
      removeAllRanges: () => {},
    } as unknown as Selection);
    rightClick(ask(items));
    expect(labels()).toEqual(['Copy', 'Reply']);
  });

  it('opens a group beside it when the pointer rests there', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const row = ask([
      { label: 'Priority', items: () => [{ label: 'High', onSelect: () => {} }] },
      { label: 'Open', onSelect: () => {} },
    ]);
    rightClick(row);
    const over = (label: string) => {
      fireEvent.pointerEnter(screen.getByText(label).closest('button')!, { pointerType: 'mouse' });
      vi.advanceTimersByTime(400);
      flush();
    };
    const group = () => screen.getByText('Priority').closest('button')!;
    expect(group().getAttribute('aria-expanded')).toBe('false');
    over('Priority');
    expect(group().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('High')).toBeTruthy();
    fireEvent.keyDown(screen.getByText('High'), { key: 'ArrowLeft' });
    flush();
    expect(group().getAttribute('aria-expanded')).toBe('false');
    over('Priority');
    over('Open');
    expect(group().getAttribute('aria-expanded')).toBe('false');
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
