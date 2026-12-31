// Windowed lists (card #139, perf rule 10): the pure window math and the
// render contract of the shared hook — a long list paints a window (the
// initial one, before any scroll), a short list paints the world exactly
// as before, and the window follows the scroll position with the list's
// own offset inside the scroller subtracted.
import { describe, expect, it, vi } from 'vitest';
import { render } from '@solidjs/testing-library';
import { For } from 'solid-js';

import {
  LIST_WINDOW_OVERSCAN,
  LIST_WINDOW_SIZE,
  LIST_WINDOW_THRESHOLD,
  windowForScroll,
  windowRange,
} from './windowed-list';
import { createWindowList, rowAt } from './create-window-list';

describe('windowRange', () => {
  it('clamps a raw window to the list bounds', () => {
    expect(windowRange(100, [0, 40])).toEqual({ start: 0, end: 40 });
    expect(windowRange(100, [90, 130])).toEqual({ start: 90, end: 100 });
    expect(windowRange(100, [-5, 20])).toEqual({ start: 0, end: 20 });
  });

  it('a list that shrank under an open window clamps cleanly', () => {
    expect(windowRange(10, [40, 80])).toEqual({ start: 10, end: 10 });
    expect(windowRange(0, [0, 40])).toEqual({ start: 0, end: 0 });
  });

  it('end never lands before start', () => {
    expect(windowRange(100, [50, 20])).toEqual({ start: 50, end: 50 });
  });
});

describe('windowForScroll', () => {
  it('pads the visible range with the list overscan on both sides', () => {
    // 600px of viewport at the 60px estimate = 10 rows + 12 overscan each side.
    const [start, end] = windowForScroll(0, 600, 60, LIST_WINDOW_OVERSCAN);
    expect(start).toBe(0);
    expect(end - start).toBe(34);
  });

  it('a scrolled position opens the window around its row', () => {
    const [start] = windowForScroll(6000, 600, 60, LIST_WINDOW_OVERSCAN); // row 100
    expect(start).toBe(88); // 100 − 12 overscan, never negative
  });

  it('a zero/negative estimate can never divide by zero', () => {
    const [start, end] = windowForScroll(100, 500, 0);
    expect(Number.isFinite(start)).toBe(true);
    expect(end).toBeGreaterThan(start);
  });
});

// ── the hook's render contract ──────────────────────────────────────────

function WindowedList(props: { count: number }) {
  const rows = () => Array.from({ length: props.count }, (_, i) => i);
  let scrollerEl: HTMLDivElement | null = null;
  let listEl: HTMLUListElement | null = null;
  const win = createWindowList({
    rows,
    viewport: () => scrollerEl,
    list: () => listEl,
    estimate: 60,
    gap: 0,
    rowSelector: '[data-row]',
  });
  return (
    <div ref={(el) => (scrollerEl = el)} onScroll={win.onScroll} style={{ height: '600px' }}>
      <ul
        ref={(el) => {
          listEl = el;
        }}
      >
        {win.rendered().start > 0 && (
          <li aria-hidden="true" style={{ height: `${win.rendered().start * 60}px` }} />
        )}
        <For each={win.rendered().slice}>{(row) => <li data-row>{row}</li>}</For>
        {win.rendered().end < rows().length && (
          <li
            aria-hidden="true"
            style={{ height: `${(rows().length - win.rendered().end) * 60}px` }}
          />
        )}
      </ul>
    </div>
  );
}

describe('createWindowList', () => {
  it('a short list paints in full — the caller cannot tell', () => {
    const { container } = render(() => <WindowedList count={LIST_WINDOW_THRESHOLD} />);
    expect(container.querySelectorAll('[data-row]').length).toBe(LIST_WINDOW_THRESHOLD);
    expect(container.querySelector('ul')!.children.length).toBe(LIST_WINDOW_THRESHOLD);
  });

  it('a long list paints the initial window, not the world', () => {
    const { container } = render(() => <WindowedList count={LIST_WINDOW_THRESHOLD + 1} />);
    const rows = container.querySelectorAll('[data-row]').length;
    expect(rows).toBeGreaterThan(0);
    expect(rows).toBeLessThanOrEqual(LIST_WINDOW_SIZE + 1);
    // The off-window rows stand in as one bottom spacer.
    expect(
      Number(
        (container.querySelector('ul')!.lastElementChild as HTMLElement).style.height.replace(
          'px',
          '',
        ),
      ),
    ).toBeGreaterThan(0);
  });

  it('the window follows the scroll position', async () => {
    const { container } = render(() => <WindowedList count={200} />);
    const scroller = container.firstElementChild as HTMLElement;
    // jsdom gives rows zero height, so the estimate stays 60 — scroll to
    // row 100 (6000px) and flush the scroll event's window move. The
    // rects are mocked to the scrolled state: the list's top edge sits
    // 6000px above the viewport, so the math's offset subtraction nets
    // to the row space (rows 0–100 scrolled past).
    Object.defineProperty(scroller, 'scrollTop', { value: 6000, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true });
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600 }) as DOMRect;
    (scroller.querySelector('ul') as HTMLElement).getBoundingClientRect = () =>
      ({ top: -6000, bottom: 6000 }) as DOMRect;
    scroller.dispatchEvent(new Event('scroll'));
    await Promise.resolve();
    const first = Number(
      (container.querySelector('[data-row]') as HTMLElement).textContent!.trim(),
    );
    expect(first).toBeGreaterThanOrEqual(80); // 100 − overscan
    expect(first).toBeLessThanOrEqual(100);

    // The browser corrects the position after the window moved: near rows are
    // there already, so the window must not move again (it never came to rest).
    Object.defineProperty(scroller, 'scrollTop', { value: 5900, configurable: true });
    (scroller.querySelector('ul') as HTMLElement).getBoundingClientRect = () =>
      ({ top: -5900, bottom: 6100 }) as DOMRect;
    scroller.dispatchEvent(new Event('scroll'));
    await Promise.resolve();
    expect(Number(container.querySelector('[data-row]')!.textContent!.trim())).toBe(first);
  });

  it('the enabled gate disengages the window (full render)', () => {
    let gate = false;
    function Gated() {
      const rows = () => Array.from({ length: 200 }, (_, i) => i);
      let scrollerEl: HTMLDivElement | null = null;
      let listEl: HTMLUListElement | null = null;
      const win = createWindowList({
        rows,
        viewport: () => scrollerEl,
        list: () => listEl,
        estimate: 60,
        gap: 0,
        rowSelector: '[data-row]',
        enabled: () => gate,
      });
      return (
        <div ref={(el) => (scrollerEl = el)}>
          <ul
            ref={(el) => {
              listEl = el;
            }}
          >
            <For each={win.rendered().slice}>{(row) => <li data-row>{row}</li>}</For>
          </ul>
        </div>
      );
    }
    const { container } = render(() => <Gated />);
    expect(container.querySelectorAll('[data-row]').length).toBe(200);
  });

  it('the scroll handler is a no-op without a viewport (SSR-safe shape)', () => {
    const spy = vi.fn();
    function NoViewport() {
      const win = createWindowList({
        rows: () => Array.from({ length: 200 }, (_, i) => i),
        viewport: () => null,
        list: () => null,
        estimate: 60,
        gap: 0,
        rowSelector: '[data-row]',
      });
      win.onScroll();
      spy(win.rendered().slice.length);
      return null;
    }
    render(() => <NoViewport />);
    expect(spy).toHaveBeenCalledWith(expect.any(Number));
  });
});

describe('rowAt', () => {
  const window = { start: 10, end: 20 };
  it.each([
    [0, 0],
    [300, 5], // the spacer above: 60 each
    [600, 10],
    [700, 11], // real rows: 100 each
    [1600, 20],
    [1660, 21], // the spacer below
  ])('%i px is row %i', (y, row) => {
    expect(rowAt(y, window, 60, 100)).toBe(row);
  });
});
