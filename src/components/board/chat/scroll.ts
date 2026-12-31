// Extracted from BoardChat (card #137): the message list's scroll
// behavior — auto-follow (latest at the bottom) and the ?chat= deep
// link's anchor. The panel hands the hook its scroller element; the
// effects are a pure move, no behaviour change.
import { createEffect } from 'solid-js';

export function createChatScroll({
  scroller,
  listLength,
  newestKey,
  anchorMessageId,
}: {
  scroller: () => HTMLDivElement | undefined;
  listLength: () => number;
  /** The newest row's stable key (#225): loading older pages grows the
   *  list ABOVE the viewport — only a NEW newest row follows. */
  newestKey: () => string | null;
  anchorMessageId: () => string | null;
}) {
  // Auto-follow: latest at the bottom — but only when the newest row
  // itself is new. A load-earlier page prepends (the list grows, the
  // newest row doesn't change), and the reader stays where they were. Somebody
  // who is at the end stays there: a message sent while the chat still loads is
  // the newest one already when the older ones arrive.
  let lastNewest: string | null = null;
  let following = true;
  let watched: HTMLElement | undefined;
  const watch = (el: HTMLElement) => {
    if (watched === el) return;
    watched = el;
    el.addEventListener(
      'scroll',
      () => (following = el.scrollTop + el.clientHeight >= el.scrollHeight - 2),
      { passive: true },
    );
  };
  createEffect(
    () => [listLength(), newestKey()] as const,
    ([, key]) => {
      if (key === lastNewest && !following) return;
      lastNewest = key;
      queueMicrotask(() => {
        const el = scroller();
        if (!el) return;
        el.scrollTop = el.scrollHeight;
        following = true;
        watch(el);
      });
    },
  );

  // Deep link (?chat=<message-id>): scroll the cited message into view
  // and flash it. Retries as pages load in — the anchor lands as soon as
  // the row exists, then stops.
  let anchoredId: string | null = null;
  createEffect(
    () => [anchorMessageId(), listLength()] as const,
    ([anchorId]) => {
      if (!anchorId || anchoredId === anchorId) return;
      queueMicrotask(() => {
        const el = scroller();
        const row = el?.querySelector(`[data-msg-id="${anchorId}"]`);
        if (!row) return;
        anchoredId = anchorId;
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        row.classList.add('orb-chat-anchor');
        setTimeout(() => row.classList.remove('orb-chat-anchor'), 2400);
      });
    },
  );
}
