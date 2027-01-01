// Where a conversation is scrolled to, for the board chat and a card's
// comments: it follows the latest, and it lands on one message (a link, a
// notification, a quote), which it flashes.
import { createEffect, createSignal, onCleanup } from 'solid-js';

import { messagePlace } from '../../../lib/nav/message-place';
import { showToast } from '../../../lib/toasts';

const FLASH = 'orb-chat-anchor';
const FLASH_MS = 2400;
/** How long to wait for a message that is newer than what is loaded. */
const LIVE_MS = 8000;
/** Frames a loaded message gets to be drawn. */
const SEEK_FRAMES = 120;

type Row = { id: string; seq?: number | null };

export function createChatScroll({
  scroller,
  rows,
  newestKey,
  anchorId,
  rowSelector,
  loadEarlier,
  noMoreEarlier,
  reveal,
  onLanded,
}: {
  scroller: () => HTMLElement | undefined;
  rows: () => readonly Row[];
  /** The newest row's stable key (#225): loading older pages grows the
   *  list ABOVE the viewport, so only a NEW newest row follows. */
  newestKey: () => string | null;
  /** The message an address points to. */
  anchorId: () => string | null;
  rowSelector: (id: string) => string;
  loadEarlier: () => Promise<void>;
  noMoreEarlier: () => boolean;
  /** Draws the row at an index, for a list that draws only a part. */
  reveal?: (index: number) => void;
  onLanded?: () => void;
}) {
  type Target = { id: string; looking?: boolean };
  const [target, setTarget] = createSignal<Target | null>(null);
  // While it goes to a message, and while that one flashes, nothing follows.
  let landing = false;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    clearTimeout(flashTimer);
    clearTimeout(liveTimer);
  });

  // Auto-follow: latest at the bottom, but only when the newest row itself is
  // new. A load-earlier page prepends (the list grows, the newest row doesn't
  // change), and the reader stays where they were. Somebody who is at the end
  // stays there: a message sent while the chat still loads is the newest one
  // already when the older ones arrive.
  let lastNewest: string | null = null;
  let following = true;
  let watched: HTMLElement | undefined;
  let height = 0;
  // A preview or a picture that arrives late makes its row taller.
  const sizes =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          if (!watched || landing) return;
          const grew = watched.clientHeight - height;
          height = watched.clientHeight;
          if (following) watched.scrollTop = watched.scrollHeight;
          // The keyboard came or went: the lowest message stays the lowest.
          else if (grew !== 0) watched.scrollTop -= grew;
        });
  onCleanup(() => sizes?.disconnect());
  const watch = (el: HTMLElement) => {
    if (watched === el) return;
    watched = el;
    height = el.clientHeight;
    sizes?.observe(el);
    let top = el.scrollTop;
    el.addEventListener(
      'scroll',
      () => {
        // Only going up stops it: a row may have grown since the jump down.
        const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
        following = atEnd || (following && el.scrollTop >= top);
        top = el.scrollTop;
      },
      { passive: true },
    );
  };
  createEffect(
    () => [rows().length, newestKey()] as const,
    ([, key]) => {
      if (key === lastNewest && !following) return;
      lastNewest = key;
      queueMicrotask(() => {
        const el = scroller();
        if (!el || landing) return;
        el.scrollTop = el.scrollHeight;
        following = true;
        watch(el);
        for (const child of el.children) sizes?.observe(child);
      });
    },
  );

  const giveUp = (message: string) => {
    clearTimeout(liveTimer);
    landing = false;
    setTarget(null);
    showToast({ message });
  };

  const flash = (id: string) => {
    const find = () => scroller()?.querySelector(rowSelector(id));
    const middle = () => find()?.scrollIntoView({ block: 'center' });
    clearTimeout(flashTimer);
    clearTimeout(liveTimer);
    middle();
    // A list that draws a part moves its rows once more when it has measured them.
    requestAnimationFrame(() => {
      middle();
      requestAnimationFrame(middle);
    });
    for (const old of document.querySelectorAll(`.${FLASH}`)) old.classList.remove(FLASH);
    find()?.classList.add(FLASH);
    following = false;
    const el = scroller();
    if (el) watch(el);
    flashTimer = setTimeout(() => {
      find()?.classList.remove(FLASH);
      landing = false;
      onLanded?.();
    }, FLASH_MS);
  };

  /** Loads older pages until the message is there. */
  const lookFor = async (id: string) => {
    let place: Awaited<ReturnType<typeof messagePlace>>;
    try {
      place = await messagePlace(id);
    } catch {
      giveUp("Couldn't reach that message. Check your connection and try again.");
      return;
    }
    if (target()?.id !== id) return;
    if (!place) {
      giveUp("That message isn't here anymore.");
      return;
    }
    const oldest = () => rows()[0]?.seq ?? null;
    while (target()?.id === id && !noMoreEarlier()) {
      const before = oldest();
      if (before === null || place.seq >= before) break;
      await loadEarlier();
      // Nothing came: it failed, or there is nothing older.
      if (oldest() === before) {
        giveUp("Couldn't load that message. Try again.");
        return;
      }
    }
    // Newer than what is loaded: the live list brings it in a moment.
    if (target()?.id === id && !rows().some((row) => row.id === id))
      liveTimer = setTimeout(() => giveUp("Couldn't load that message. Try again."), LIVE_MS);
  };

  createEffect(
    () => [target(), rows().length, newestKey()] as const,
    ([wanted]) => {
      if (!wanted) return;
      queueMicrotask(() => {
        if (target() !== wanted) return;
        const index = rows().findIndex((row) => row.id === wanted.id);
        if (index < 0) {
          if (wanted.looking || rows().length === 0) return;
          wanted.looking = true;
          void lookFor(wanted.id);
          return;
        }
        clearTimeout(liveTimer);
        // A list that draws a part needs a moment for the row, more so while the
        // chat still loads.
        const seek = (tries: number) => {
          if (target() !== wanted) return;
          if (scroller()?.querySelector(rowSelector(wanted.id))) {
            setTarget(null);
            flash(wanted.id);
            return;
          }
          if (tries === 0) return giveUp("Couldn't load that message. Try again.");
          const now = rows().findIndex((row) => row.id === wanted.id);
          if (now >= 0) reveal?.(now);
          requestAnimationFrame(() => seek(tries - 1));
        };
        seek(SEEK_FRAMES);
      });
    },
  );

  const land = (id: string) => {
    landing = true;
    setTarget({ id });
  };
  createEffect(
    () => anchorId(),
    (id) => {
      if (id) land(id);
    },
  );
  return { land };
}
