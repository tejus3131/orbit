// A click on a message's chip. Its address (`/m/:id`) works everywhere; here
// the conversation is one step away, so the board does not close and open again.
import { showToast } from '../../lib/toasts';
import { track } from '../../lib/telemetry';
import { messageHref, messagePlace } from '../../lib/nav/message-place';

/** True when the click was on such a chip and is being answered. */
export function openMessageChip(
  event: MouseEvent,
  here: {
    /** What is on screen: a board's chat, a card's comments, or a conversation. */
    boardId?: string;
    cardId?: string;
    channelId?: string;
    land: (messageId: string) => void;
    navigate: (to: string) => void;
  },
): boolean {
  const chip = (event.target as HTMLElement | null)?.closest?.<HTMLAnchorElement>(
    'a[data-message-id], a[data-comment-id]',
  );
  const id = chip?.dataset.messageId ?? chip?.dataset.commentId;
  if (!chip || !id) return false;
  // A new tab or window is the browser's to open.
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button > 0)
    return true;
  event.preventDefault();
  track('link_opened', { kind: 'message' });
  void messagePlace(id)
    // No answer: the page behind the address says why.
    .catch(() => undefined)
    .then((place) => {
      // What was shared of it stands here already; there is nowhere to go.
      if (place === undefined) here.navigate(`/m/${id}`);
      else if (!place)
        showToast({ message: 'Only people in that conversation can open it.', tone: 'plain' });
      else if (
        place.channelId
          ? place.channelId === here.channelId
          : place.cardId
            ? place.cardId === here.cardId
            : place.boardId === here.boardId
      )
        here.land(id);
      else here.navigate(messageHref(id, place));
    });
  return true;
}
