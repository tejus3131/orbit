// Someone answers whether they may be recorded. Signed in, the account keeps the
// answer and this browser follows it; signed out, only this browser knows.
import { revalidate } from '@solidjs/router';

import { saveConsent, type ConsentAnswer } from './consent';
import { track } from './telemetry';
import { chooseTracking } from './tracking-choice';

export async function answerTracking(
  on: boolean,
  place: ConsentAnswer['place'] | 'visitor',
): Promise<void> {
  if (place !== 'visitor') {
    await saveConsent({ tracking: on, place });
    // Wait: until the account says yes, nothing is linked to it.
    await revalidate('me');
  }
  chooseTracking(on ? 'on' : 'off');
  track('tracking_answered', { answer: on ? 'yes' : 'no', place });
}

/** The popup after the terms changed. `tracking` only when it was asked there. */
export async function acceptNewTerms(tracking?: boolean): Promise<void> {
  await saveConsent({ terms: true, tracking, place: 'again' });
  if (tracking !== undefined) {
    chooseTracking(tracking ? 'on' : 'off');
    track('tracking_answered', { answer: tracking ? 'yes' : 'no', place: 'again' });
  }
  await revalidate('me');
}

/** The welcome page's Continue: the terms, and the answer that goes with them. */
export async function acceptWelcome(tracking: boolean): Promise<void> {
  await saveConsent({ terms: true, tracking, place: 'welcome' });
  chooseTracking(tracking ? 'on' : 'off');
  track('tracking_answered', { answer: tracking ? 'yes' : 'no', place: 'welcome' });
  await revalidate('me');
}
