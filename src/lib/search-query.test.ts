// Card #237: searching a card by its number. `234` and `#234` must both
// resolve to card number 234 (exact matches ranked first, then the usual
// title/description text matches), matching the MCP `search` op
// (0096_search_card_number.sql) — this module is the one place that
// decides, so both surfaces stay in step.
import { describe, expect, it } from 'vitest';

import { parseCardQuery, rankCardNumberFirst } from './search-query';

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

describe('rankCardNumberFirst', () => {
  const hits = [
    { id: 'a', number: 7, title: 'Seed card 7' },
    { id: 'b', number: 234, title: 'Contains 234 in the title' },
    { id: 'c', number: 234, title: 'Another number 234' },
    { id: 'd', number: null, title: 'Legacy card' },
  ];

  it('ranks exact number matches first, preserving the rest of the order', () => {
    expect(rankCardNumberFirst(hits, 234).map((hit) => hit.id)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('leaves the order untouched for a text query', () => {
    expect(rankCardNumberFirst(hits, null)).toBe(hits);
  });

  it('does not mutate the input array', () => {
    const copy = [...hits];
    rankCardNumberFirst(hits, 234);
    expect(hits).toEqual(copy);
  });
});
