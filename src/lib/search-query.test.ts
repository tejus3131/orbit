// Card #237: searching a card by its number. `234` and `#234` must both
// resolve to card number 234 (exact matches ranked first, then the usual
// title/description text matches), matching the MCP `search` op
// (0096_search_card_number.sql) — this module is the one place that
// decides, so both surfaces stay in step.
import { describe, expect, it } from 'vitest';

import { exactFirst, parseCardQuery } from './search-query';

describe('parseCardQuery', () => {
  it('treats a bare integer as a card-number lookup', () => {
    expect(parseCardQuery('234')).toEqual({
      number: 234,
      filter: 'number.eq.234,title.ilike.%234%,description.ilike.%234%',
    });
  });

  it('treats #<integer> the same as the bare integer', () => {
    expect(parseCardQuery('#234')).toEqual(parseCardQuery('234'));
  });

  it('keeps the number lookup for padded input', () => {
    expect(parseCardQuery('  #234 ').number).toBe(234);
  });

  it('falls back to a text filter for non-numeric queries', () => {
    expect(parseCardQuery('login bug')).toEqual({
      number: null,
      filter: 'title.ilike.%login bug%,description.ilike.%login bug%',
    });
  });

  it('keeps a # in a text query that is not a number', () => {
    expect(parseCardQuery('#urgent')).toEqual({
      number: null,
      filter: 'title.ilike.%#urgent%,description.ilike.%#urgent%',
    });
  });

  it('returns no filter for a blank query', () => {
    expect(parseCardQuery('')).toEqual({ number: null, filter: null });
    expect(parseCardQuery('   ')).toEqual({ number: null, filter: null });
    expect(parseCardQuery(undefined)).toEqual({ number: null, filter: null });
  });

  it('does not read # alone as number 0', () => {
    // Number('') is 0 — the old inline code turned a lone # into
    // eq(number, 0). A bare # is a (wrong) text query.
    expect(parseCardQuery('#')).toEqual({
      number: null,
      filter: 'title.ilike.%#%,description.ilike.%#%',
    });
  });

  it('rejects numbers beyond the int4 column as text queries', () => {
    // cards.number is integer: a wider value can never equal it, and
    // PostgREST rejects the filter outright — search it as text instead.
    expect(parseCardQuery('99999999999').number).toBe(null);
  });
});

describe('exactFirst', () => {
  it('puts the exact matches first and does not repeat them', () => {
    const exact = [{ id: 'b' }];
    const matched = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(exactFirst(exact, matched).map((row) => row.id)).toEqual(['b', 'a', 'c']);
  });

  it('keeps an exact match the capped text fetch left out', () => {
    expect(exactFirst([{ id: 'old' }], [{ id: 'new' }]).map((row) => row.id)).toEqual([
      'old',
      'new',
    ]);
  });

  it('leaves a text query as it came', () => {
    expect(exactFirst([], [{ id: 'a' }, { id: 'c' }])).toEqual([{ id: 'a' }, { id: 'c' }]);
  });
});
