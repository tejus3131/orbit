// Board writes that are sent once, now, and never queued for later: a claim
// released an hour late could end somebody else's. The route hands these to
// the engine as an op's send (L3), so no component calls the server itself.
import { markCard } from '../boards';
import type { CardMark } from '../card-links';

export const sendCardMark = (cardId: string, change: CardMark) => () => markCard(cardId, change);
