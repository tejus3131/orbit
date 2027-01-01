// A phone lays its keyboard over the page and pushes the whole page up, so that
// what you were reading leaves the screen. Here the frame becomes as tall as what
// is left above the keyboard instead (`--orb-height` in app.css).
//
// The phone tells how tall the keyboard is only when it is there, and by then it
// has pushed. So a tap into a field that will be covered makes the room first, as
// much as the keyboard took the last time, and then focuses it: what is not
// covered is not pushed.

/** Less than this is the browser's own bar coming or going. */
const KEYBOARD = 120;
const SEEN_KEY = 'orb-keyboard';
/** A keyboard is there by then; a tablet with a real one never shows it. */
const COMES_MS = 700;
/** Longer than this it selects text, or opens a menu. */
const HELD_MS = 350;
const WRITTEN_IN = 'input, textarea, [contenteditable="true"]';
const GLIDE = '250ms';

const field = (target: EventTarget | null) => {
  const found = target instanceof Element ? target.closest<HTMLElement>(WRITTEN_IN) : null;
  return found?.closest('.orb-frame') ? found : null;
};

/** Where in the text it was tapped; a field that is moved first has no tap. */
function placeCaret(el: HTMLElement, caret: Range | null) {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    try {
      el.setSelectionRange(el.value.length, el.value.length);
    } catch {
      // a kind of field that has no caret
    }
  } else if (caret && el.contains(caret.startContainer)) {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(caret);
  }
}

export function keepAboveKeyboard(): () => void {
  const view = window.visualViewport;
  if (!view || !window.matchMedia('(pointer: coarse)').matches) return () => {};
  const root = document.documentElement;
  const { style } = root;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tap: { el: HTMLElement; x: number; y: number; at: number } | null = null;

  const room = (height: number | null, glide: string) => {
    style.setProperty('--orb-glide', glide);
    if (height === null) style.removeProperty('--orb-height');
    else style.setProperty('--orb-height', `${Math.round(height)}px`);
  };
  /** Another for each way the phone is held. */
  const key = () => `${SEEN_KEY}-${root.clientWidth}`;
  const lastSeen = () => {
    try {
      return Number(localStorage.getItem(key())) || root.clientHeight / 2;
    } catch {
      return root.clientHeight / 2;
    }
  };
  // `innerHeight` shrinks with the keyboard on an iPhone; the root does not.
  const keyboard = () => root.clientHeight - view.height;

  const fit = () => {
    // Zoomed in, the page is meant to be larger than the screen.
    if (view.scale > 1.05 || keyboard() < KEYBOARD || !field(document.activeElement)) {
      room(null, GLIDE);
      return;
    }
    clearTimeout(timer);
    room(view.height, GLIDE);
    if (view.offsetTop > 0 || window.scrollY > 0) window.scrollTo(0, 0);
    try {
      localStorage.setItem(key(), String(Math.round(keyboard())));
    } catch {
      // blocked storage: guessed again next time
    }
  };
  const onTouch = (event: TouchEvent) => {
    const el = field(event.target);
    const at = event.touches[0];
    tap =
      el && at && event.touches.length === 1 && el !== document.activeElement
        ? { el, x: at.clientX, y: at.clientY, at: event.timeStamp }
        : null;
  };
  const onLift = (event: TouchEvent) => {
    const at = event.changedTouches[0];
    if (!tap || !at || !event.cancelable) return;
    const { el, x, y } = tap;
    const moved = Math.hypot(at.clientX - x, at.clientY - y) > 10;
    if (moved || event.timeStamp - tap.at > HELD_MS || keyboard() > KEYBOARD) return;
    // High enough, it is never covered, nor pushed.
    if (el.getBoundingClientRect().bottom < root.clientHeight - lastSeen()) return;
    event.preventDefault();
    const caret = document.caretRangeFromPoint?.(x, y) ?? null;
    room(root.clientHeight - lastSeen(), '0ms');
    el.focus({ preventScroll: true });
    placeCaret(el, caret);
    // The phone has looked. Back to where it was, to rise with the keyboard.
    const height = root.clientHeight - lastSeen();
    room(null, '0ms');
    void el.offsetHeight;
    room(height, GLIDE);
    clearTimeout(timer);
    timer = setTimeout(fit, COMES_MS);
  };
  const onBlur = () => {
    clearTimeout(timer);
    // On to the next field, the keyboard stays.
    timer = setTimeout(() => {
      if (!field(document.activeElement)) room(null, GLIDE);
    });
  };

  // A push that came all the same.
  const onScroll = () => {
    if (style.getPropertyValue('--orb-height') && view.offsetTop > 0) window.scrollTo(0, 0);
  };

  document.addEventListener('touchstart', onTouch, { passive: true, capture: true });
  document.addEventListener('touchend', onLift, { passive: false });
  document.addEventListener('focusout', onBlur);
  view.addEventListener('resize', fit);
  view.addEventListener('scroll', onScroll);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('touchstart', onTouch, { capture: true });
    document.removeEventListener('touchend', onLift);
    document.removeEventListener('focusout', onBlur);
    view.removeEventListener('resize', fit);
    view.removeEventListener('scroll', onScroll);
    style.removeProperty('--orb-height');
  };
}
