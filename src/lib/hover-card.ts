// When the card over a name, tag or card reference opens and closes. The
// pointer decides, wherever on the page it is: a card that waited for its own
// panel to notice the pointer leave stayed open after a quick move.
import { createSignal, onCleanup } from 'solid-js';

export type HoverTarget = {
  kind: 'user' | 'card' | 'tag' | 'team';
  id: string;
  rect: DOMRect;
};

/** A pass over a name on the way elsewhere opens nothing. */
const OPEN_MS = 200;
/** Time to reach the card across the gap, or another name on the way. */
const LEAVE_MS = 250;

const SELECTOR = '[data-user-id], [data-card-ref], [data-card-id], [data-tag-id], [data-team-id]';

/** What the pointer is on, if it is something with a card. */
export function hoverTarget(event: MouseEvent): HoverTarget | null {
  const chip = (event.target as HTMLElement | null)?.closest?.(SELECTOR);
  if (!chip) return null;
  const rect = chip.getBoundingClientRect();
  const read = (name: string) => chip.getAttribute(`data-${name}`);
  const of = (kind: HoverTarget['kind'], id: string | null) => (id ? { kind, id, rect } : null);
  return (
    of('user', read('user-id')) ??
    of('tag', read('tag-id')) ??
    of('card', read('card-ref') ?? read('card-id')) ??
    of('team', read('team-id'))
  );
}

const same = (a: HoverTarget | null, b: HoverTarget | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.kind === b.kind &&
    a.id === b.id &&
    a.rect.top === b.rect.top &&
    a.rect.left === b.rect.left);

const on = (target: HoverTarget | null, event: PointerEvent) =>
  !!target &&
  event.clientX >= target.rect.left &&
  event.clientX <= target.rect.right &&
  event.clientY >= target.rect.top &&
  event.clientY <= target.rect.bottom;

export function createHoverCard() {
  const [hover, setHover] = createSignal<HoverTarget | null>(null, { ownedWrite: true });
  let card: HTMLElement | null = null;
  let shown: HoverTarget | null = null;
  /** Where the timer is heading, while one runs. */
  let aim: { to: HoverTarget | null; timer: ReturnType<typeof setTimeout> } | null = null;

  const rest = () => {
    if (aim) clearTimeout(aim.timer);
    aim = null;
  };
  const show = (to: HoverTarget | null) => {
    rest();
    shown = to;
    setHover(to);
    if (!to) listen(false);
  };
  const head = (to: HoverTarget | null, ms: number) => {
    if (same(to, shown)) return rest();
    if (aim && same(to, aim.to)) return;
    rest();
    aim = { to, timer: setTimeout(() => show(to), ms) };
  };

  const onMove = (event: PointerEvent) => {
    if (on(shown, event) || card?.contains(event.target as Node)) rest();
    else if (!aim || !on(aim.to, event)) head(null, LEAVE_MS);
  };
  const onLeave = () => head(null, LEAVE_MS);
  // The name moved from under its card.
  const onScroll = (event: Event) => {
    if (!card?.contains(event.target as Node)) show(null);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') show(null);
  };
  let listening = false;
  const listen = (start: boolean) => {
    if (start === listening) return;
    listening = start;
    const change = start ? 'addEventListener' : 'removeEventListener';
    document[change]('pointermove', onMove as EventListener);
    document.documentElement[change]('pointerleave', onLeave);
    document[change]('scroll', onScroll, true);
    document[change]('keydown', onKey as EventListener);
  };
  onCleanup(() => {
    rest();
    listen(false);
  });

  return {
    hover,
    /** The pointer is on `target`, or null: the card goes at once. */
    setHover: (target: HoverTarget | null) => {
      if (!target) return show(null);
      listen(true);
      head(target, OPEN_MS);
    },
    cardRef: (element: HTMLElement) => {
      card = element;
    },
  };
}
