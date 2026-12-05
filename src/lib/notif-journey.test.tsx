// The notification → card open journey mark (card #139): arming at the
// click, settling at the drawer open, and the guard rails — a settle for
// another card is a no-op, a stale arm records nothing, and a second arm
// retargets the first.
import { describe, expect, it } from 'vitest';

import { armNotifCardJourney, settleNotifCardJourney } from './notif-journey';
import { perfClear, perfInFlight, perfStats } from './perf';

describe('notif-journey', () => {
  it('records click → drawer open for the armed card', () => {
    perfClear();
    armNotifCardJourney('card-1');
    expect(perfInFlight()).toEqual(['notif-card-open']);
    settleNotifCardJourney('card-1');
    expect(perfStats().find((s) => s.label === 'notif-card-open')?.count).toBe(1);
    expect(perfInFlight()).toEqual([]);
    perfClear();
  });

  it('a settle for another card leaves the mark alone', () => {
    perfClear();
    armNotifCardJourney('card-1');
    settleNotifCardJourney('card-2');
    expect(perfStats().find((s) => s.label === 'notif-card-open')).toBeUndefined();
    expect(perfInFlight()).toEqual(['notif-card-open']);
    perfClear();
  });

  it('a second arm retargets (the newest click is the journey being measured)', () => {
    perfClear();
    armNotifCardJourney('card-1');
    armNotifCardJourney('card-2');
    settleNotifCardJourney('card-1'); // stale — no record
    settleNotifCardJourney('card-2'); // the live one
    expect(perfStats().find((s) => s.label === 'notif-card-open')?.count).toBe(1);
    perfClear();
  });
});
