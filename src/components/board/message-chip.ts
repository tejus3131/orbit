// A click on a message's chip. Its address (`/m/:id`) works everywhere; here
// the conversation is one step away, so the board does not close and open again.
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
  void messagePlace(id)
    .catch(() => null)
    .then((place) => {
      // The page behind the address says why it cannot be opened.
      if (!place) here.navigate(`/m/${id}`);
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
