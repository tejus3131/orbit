import { describe, expect, it } from 'vitest';

import { filtersOf, filtering, fullIndex, matchesFilters, withFilters } from './board-filters';
import type { CardView } from './boards';

const card = (patch: Partial<CardView>) =>
  ({ assignees: [], priority: null, ...patch }) as CardView;
const ids = (...list: string[]) => list.map((id) => ({ id }));

describe('board filters', () => {
  it('round-trips through the address and leaves the panel alone', () => {
    const search = withFilters('?card=c1', {
      mine: true,
      needsYou: true,
      people: ['p1', 'p2'],
      tags: ['t1'],
      priorities: ['high'],
    });
    expect(search).toContain('card=c1');
    expect(filtersOf(search)).toEqual({
      mine: true,
      needsYou: true,
      people: ['p1', 'p2'],
      tags: ['t1'],
      priorities: ['high'],
    });
    expect(withFilters(search, filtersOf(''))).toBe('?card=c1');
    expect(filtering(filtersOf('?card=c1'))).toBe(false);
  });

  it('matches any within a kind and all across kinds', () => {
    const filters = filtersOf('?person=p1&person=p2&priority=high');
    expect(matchesFilters(card({ assignees: ['p2'], priority: 'high' }), [], filters, [])).toBe(
      true,
    );
    expect(matchesFilters(card({ assignees: ['p2'], priority: 'low' }), [], filters, [])).toBe(
      false,
    );
    expect(matchesFilters(card({ priority: 'high' }), [], filters, [])).toBe(false);
  });

  it('shows only what waits for a person', () => {
    const waiting = filtersOf('?needs=you');
    expect(filtering(waiting)).toBe(true);
    expect(matchesFilters(card({ needs_you: true }), [], waiting, [])).toBe(true);
    expect(matchesFilters(card({ needs_you: false }), [], waiting, [])).toBe(false);
  });

  it('counts a card assigned to a team I am in as mine', () => {
    const mine = filtersOf('?mine=1');
    expect(matchesFilters(card({ assignees: ['team'] }), [], mine, ['me', 'team'])).toBe(true);
    expect(matchesFilters(card({ assignees: ['other'] }), [], mine, ['me'])).toBe(false);
  });

  it('maps a drop slot in the shown list to the whole list', () => {
    const all = ids('a', 'b', 'c', 'd');
    expect(fullIndex(all, ids('b', 'd'), 1)).toBe(3);
    expect(fullIndex(all, ids('b'), 1)).toBe(2);
    expect(fullIndex(all, [], 0)).toBe(4);
  });
});
