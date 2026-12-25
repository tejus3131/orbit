// Dragging with a mouse, carried by the app instead of the browser: while the
// browser drags it draws the system's cursor and no page can change that.
//
// The browser still says when a drag starts. It is stopped there, and what
// follows speaks the same events (dragover, drop, dragend), so a list or a card
// need not know who carries it. Touch keeps the browser's own drag: it has no
// cursor, and lifts by a long press.
import { flush } from 'solid-js';

/** A browser's own drag repeats itself while held still, and the board scrolls
 *  under a pointer that rests at its edge. */
const REPEAT_MS = 50;

type Point = { x: number; y: number };

/** Takes over mouse drags on the page until the returned function is called. */
export function installMouseDrag(): () => void {
  let pointer: { id: number; mouse: boolean } | null = null;
  let stop: (() => void) | null = null;
  const onDown = (event: PointerEvent) => {
    pointer = { id: event.pointerId, mouse: event.pointerType === 'mouse' };
  };
  const onStart = (event: DragEvent) => {
    // A picture or a piece of text in a card is not what is being moved, and a
    // link anywhere else still drags as the browser has it.
    const from = event.target as Node;
    const source = (from instanceof Element ? from : from.parentElement)?.closest<HTMLElement>(
      '[draggable="true"]',
    );
    if (!pointer?.mouse || !source) return;
    event.preventDefault();
    stop?.();
    stop = carry(source, pointer.id, { x: event.clientX, y: event.clientY });
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('dragstart', onStart);
  return () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('dragstart', onStart);
    stop?.();
  };
}

/** Returns what puts it back where it was. */
function carry(source: HTMLElement, pointerId: number, from: Point): () => void {
  const root = document.documentElement;
  const picture = pictureOf(source);
  let at = from;
  let told = 0;
  let moved = true;
  let frame = 0;
  let ended = false;

  const send = (type: string, target: Element) =>
    !target.dispatchEvent(
      new DragEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }),
    );
  /** What last took the pointer, inside out: its shadow stays there while the
   *  pointer is between two lists or off the board, and so does the landing. */
  let takers: Element[] = [];
  const over = () => {
    const target = document.elementFromPoint(at.x, at.y);
    if (!target || !send('dragover', target)) return;
    takers = [];
    for (let one: Element | null = target; one; one = one.parentElement) takers.push(one);
  };
  const step = (now: number) => {
    if (moved || now - told > REPEAT_MS) {
      picture.style.translate = `${at.x - from.x}px ${at.y - from.y}px`;
      moved = false;
      told = now;
      over();
    }
    frame = requestAnimationFrame(step);
  };

  const done = (dropped: boolean) => {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', onKey, true);
    // What is dragged learns of it a tick after the start, and on a busy page
    // the end can arrive within that same tick.
    setTimeout(() => {
      if (dropped) {
        over();
        // The place just pointed at is what the drop reads.
        flush();
        // A shadow that moved on took the very element with it.
        const taker = takers.find((one) => one.isConnected);
        if (taker) send('drop', taker);
      }
      send('dragend', source);
      picture.remove();
      root.removeAttribute('data-dragging');
      if (root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
    }, 0);
  };
  const cancel = () => done(false);
  const onMove = (event: PointerEvent) => {
    // Let go where the page could not hear it.
    if (event.buttons === 0) return cancel();
    at = { x: event.clientX, y: event.clientY };
    moved = true;
  };
  const onUp = (event: PointerEvent) => {
    at = { x: event.clientX, y: event.clientY };
    swallowClick();
    done(true);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    window.addEventListener('pointerup', swallowClick, { capture: true, once: true });
    cancel();
  };

  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('keydown', onKey, true);
  // Nothing passed on the way is hovered, and leaving the window loses nothing.
  try {
    root.setPointerCapture(pointerId);
  } catch {
    // the button is up already: the next move ends it
  }
  root.setAttribute('data-dragging', '');
  document.body.append(picture);
  frame = requestAnimationFrame(step);
  return cancel;
}

/** Letting go is no click on what lies there. */
function swallowClick() {
  const swallow = (click: MouseEvent) => {
    click.preventDefault();
    click.stopPropagation();
  };
  window.addEventListener('click', swallow, true);
  setTimeout(() => window.removeEventListener('click', swallow, true), 0);
}

/** The thing itself, as it looked when it was picked up. */
function pictureOf(source: HTMLElement): HTMLElement {
  const { left, top, width, height } = source.getBoundingClientRect();
  const picture = source.cloneNode(true) as HTMLElement;
  picture.removeAttribute('data-card-id');
  picture.removeAttribute('data-scroll-item');
  picture.inert = true;
  picture.classList.add('orb-carried');
  Object.assign(picture.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
  });
  return picture;
}
