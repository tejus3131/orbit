import { describe, expect, it } from 'vitest';

import {
  consentOf,
  mayAskAgain,
  mustAcceptTerms,
  nameToSend,
  TERMS_VERSION,
} from './consent-rules';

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

it('sends people to the welcome page for new or changed terms only', () => {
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
