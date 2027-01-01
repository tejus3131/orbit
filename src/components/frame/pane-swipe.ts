// On a phone the left pane follows the finger: pulled in from the left, pushed
// back out. What scrolls sideways, text being written and a card being held keep
// their own gesture.

/** How near the edge an iPhone would rather go back a page. */
const EDGE = 24;
/** Before this far it may still be a tap or a scroll. */
const DECIDE = 10;
/** Held this long, it is a card picked up, not a swipe. */
const HELD = 350;

const busy = (target: Element | null, frame: HTMLElement) => {
  if (target?.closest('input, textarea, [contenteditable="true"], dialog, [popover], .orb-panel'))
    return true;
  for (let el = target; el && el !== frame; el = el.parentElement)
    if (el.scrollLeft > 1) return true;
  return false;
};

export function installPaneSwipe(
  frame: HTMLElement,
  pane: { here: () => boolean; open: () => boolean; set: (open: boolean) => void },
): () => void {
  let drop: (() => void) | undefined;

  const start = (event: TouchEvent) => {
    drop?.();
    const touch = event.touches[0];
    if (!touch || event.touches.length > 1 || !pane.here()) return;
    if (!window.matchMedia('(max-width: 839px)').matches) return;
    const target = event.target as Element | null;
    const wasOpen = pane.open();
    if (!wasOpen && busy(target, frame)) return;
    const from = { x: touch.clientX, y: touch.clientY, at: event.timeStamp };
    // Taken from the browser, which would go back a page; a tap is given back.
    const edge = !wasOpen && from.x < EDGE && event.cancelable;
    if (edge) event.preventDefault();

    let left: HTMLElement | null = null;
    let width = 0;
    let last = { x: from.x, at: from.at };
    let speed = 0;
    const shift = (x: number) => Math.min(0, x - from.x - (wasOpen ? 0 : width));

    const move = (now: TouchEvent) => {
      const { clientX: x, clientY: y } = now.touches[0]!;
      if (!left) {
        const [dx, dy] = [x - from.x, y - from.y];
        if (Math.abs(dx) < DECIDE && Math.abs(dy) < DECIDE) return;
        const wrongWay = wasOpen ? dx > 0 : dx < 0;
        if (Math.abs(dy) > Math.abs(dx) || wrongWay || now.timeStamp - from.at > HELD) {
          drop?.();
          return;
        }
        pane.set(true);
        left = frame.querySelector<HTMLElement>('.orb-left');
        if (!left) return drop?.();
        width = left.offsetWidth;
        left.style.transition = 'none';
      }
      if (now.cancelable) now.preventDefault();
      speed = (x - last.x) / Math.max(1, now.timeStamp - last.at);
      last = { x, at: now.timeStamp };
      left.style.transform = `translateX(${shift(x)}px)`;
    };
    const end = (now: TouchEvent) => {
      const moved = left;
      drop?.();
      if (!moved) {
        if (edge && now.type === 'touchend' && now.timeStamp - from.at < HELD)
          (target as HTMLElement | null)?.click();
        return;
      }
      const open = Math.abs(speed) > 0.4 ? speed > 0 : shift(last.x) > -width / 2;
      const settle = () => {
        moved.style.transition = moved.style.transform = '';
        pane.set(open);
      };
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return settle();
      moved.style.transition = 'transform 160ms ease-out';
      moved.style.transform = open ? 'translateX(0)' : 'translateX(-105%)';
      setTimeout(settle, 170);
    };
    frame.addEventListener('touchmove', move, { passive: false });
    frame.addEventListener('touchend', end);
    frame.addEventListener('touchcancel', end);
    drop = () => {
      frame.removeEventListener('touchmove', move);
      frame.removeEventListener('touchend', end);
      frame.removeEventListener('touchcancel', end);
      drop = undefined;
    };
  };
  frame.addEventListener('touchstart', start, { passive: false });
  return () => {
    drop?.();
    frame.removeEventListener('touchstart', start);
  };
}
