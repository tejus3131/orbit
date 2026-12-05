// The notification → card open mark (card #139, perf rule 5): one
// budgeted measurement of the journey the prefetch exists for — a
// notification arrives, its target warms on idle (lib/prefetch.ts), the
// click navigates, and the card's drawer paints from the cache.
//
// The mark is armed at the click (NotificationFeed) and settled when the
// board route actually opens that card's drawer (the ?card= deep link
// fires openCard once the board snapshot carries the row — a warm board
// is the prefetch's doing). Arming is keyed to the card id, so a click
// whose navigation never lands cannot record into a LATER card's open:
// an unmatched settle is a no-op and an armed mark that never settles
// records nothing (perf marks only ever record on their own end).
import { perfCancel, perfEnd, perfStart } from './perf';

/** How long an armed mark stays settleable — the click's navigation is
 *  a seconds-scale affair; an arm that outlived it (closed tab, failed
 *  route) must never record into a much later open of the same card. */
const ARM_TTL_MS = 10_000;

let armedCardId: string | null = null;
let armedAt = 0;

/** The notification click: start the journey's clock for this card. */
export function armNotifCardJourney(cardId: string): void {
  armedCardId = cardId;
  armedAt = Date.now();
  perfStart('notif-card-open');
}

/** The drawer opened for a card — settle the mark when it is the armed
 *  one, inside the TTL; any other card (or a stale arm) leaves the mark
 *  to expire unrecorded. */
export function settleNotifCardJourney(cardId: string): void {
  if (armedCardId !== cardId) return;
  armedCardId = null;
  if (Date.now() - armedAt > ARM_TTL_MS) {
    perfCancel('notif-card-open');
    return;
  }
  perfEnd('notif-card-open');
}
