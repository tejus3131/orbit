import { describe, expect, it } from 'vitest';

import {
  consentOf,
  mayAskAgain,
  mustAcceptTerms,
  nameToSend,
  neverAccepted,
  TERMS_VERSION,
  termsChanged,
} from './consent-rules';
import { RECORDING_VERSION, yesIsOutdated } from './recording-version';

const DAY = 24 * 60 * 60_000;
const at = Date.parse('2027-01-01T00:00:00Z');
const no = (refusals: number) => ({
  terms_version: TERMS_VERSION,
  tracking: false,
  tracking_answered_at: new Date(at).toISOString(),
  tracking_refusals: refusals,
});

describe('when to ask again', () => {
  it.each([
    [1, 1],
    [2, 3],
    [3, 7],
    [4, 14],
    [20, 14],
  ])('after refusal %i, wait %i days', (refusals, days) => {
    for (const country of ['IN', 'US']) {
      expect(mayAskAgain(no(refusals), country, at + days * DAY - 1)).toBe(false);
      expect(mayAskAgain(no(refusals), country, at + days * DAY)).toBe(true);
    }
  });

  it.each(['GB', 'DE', null])('a no holds for six months in %s', (country) => {
    expect(mayAskAgain(no(1), country, at + 182 * DAY)).toBe(false);
    expect(mayAskAgain(no(1), country, at + 183 * DAY)).toBe(true);
  });

  it('never asks someone who said yes, or was not asked yet', () => {
    expect(mayAskAgain({ ...no(0), tracking: true }, 'IN', at + 900 * DAY)).toBe(false);
    expect(consentOf(null, 'IN', at)).toEqual({ terms: null, tracking: null, askAgain: false });
  });
});

it('sends only who never agreed to the welcome page; the rest get the popup', () => {
  const me = (terms: string | null) => ({ consent: { terms, tracking: null, askAgain: false } });
  const both = (who: Parameters<typeof neverAccepted>[0]) => [
    neverAccepted(who),
    termsChanged(who),
  ];
  expect(both(me(null))).toEqual([true, false]);
  expect(both(me('2025-01-01'))).toEqual([false, true]);
  expect(both(me(TERMS_VERSION))).toEqual([false, false]);
  expect(both({})).toEqual([false, false]); // a profile saved by an older version
  expect(both(null)).toEqual([false, false]);
});

it('asks about recording again only after a yes to less than we record now', () => {
  const consent = { terms: '2025-01-01', tracking: true, askAgain: false };
  expect(yesIsOutdated(consent)).toBe(true);
  expect(yesIsOutdated({ ...consent, tracking: false })).toBe(false);
  expect(yesIsOutdated({ ...consent, tracking: null })).toBe(false);
  expect(yesIsOutdated({ ...consent, terms: RECORDING_VERSION })).toBe(false);
  expect(yesIsOutdated(undefined)).toBe(false);
  expect(RECORDING_VERSION <= TERMS_VERSION).toBe(true);
});

it('knows who has not agreed to the terms in force', () => {
  const consent = { terms: TERMS_VERSION, tracking: null, askAgain: false };
  expect(mustAcceptTerms({ consent })).toBe(false);
  expect(mustAcceptTerms({ consent: { ...consent, terms: null } })).toBe(true);
  expect(mustAcceptTerms({ consent: { ...consent, terms: '2025-01-01' } })).toBe(true);
  expect(mustAcceptTerms({})).toBe(false); // a profile saved by an older version
  expect(mustAcceptTerms(null)).toBe(false);
});

describe('the name analytics may show', () => {
  const yes = { terms: TERMS_VERSION, tracking: true, askAgain: false };
  it.each([
    ['after a yes', { display_name: ' Ada ', consent: yes }, 'Ada'],
    ['not after a no', { display_name: 'Ada', consent: { ...yes, tracking: false } }, null],
    [
      'not after a yes to older terms',
      { display_name: 'Ada', consent: { ...yes, terms: '1' } },
      null,
    ],
    ['not from a profile that knows no answer', { display_name: 'Ada' }, null],
    ['not an email address', { display_name: 'ada@orbit.test', consent: yes }, null],
    ['not an empty name', { display_name: ' ', consent: yes }, null],
    ['not for a visitor', null, null],
  ])('%s', (_, me, name) => {
    expect(nameToSend(me)).toBe(name);
  });
});
