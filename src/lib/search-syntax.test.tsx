import { describe, expect, it } from 'vitest';

import {
  parseSearch,
  resolveSearch,
  searchSaved,
  setFilter,
  type SearchNames,
} from './search-syntax';

const names: SearchNames = {
  boards: [{ id: 'b1', name: 'Big Roadmap' }],
  tags: [{ id: 't1', name: 'perf' }],
  members: [{ person_id: 'p1', user_id: 'u1', display_name: 'Asha' }],
  teams: [{ id: 'g1', name: 'Core', members: [{ user_id: 'u1' }] }],
  meId: 'u1',
};

describe('the search query', () => {
  it('splits filters from the words', () => {
    expect(parseSearch('slow board:"Big Roadmap" is:finished assignee:@me load')).toMatchObject({
      text: 'slow load',
      is: 'finished',
      board: ['Big Roadmap'],
      assignee: ['me'],
    });
  });

  it('changes one filter and keeps the rest', () => {
    const query = 'slow tag:perf is:finished';
    expect(setFilter(query, 'tag', ['two words'])).toBe('slow is:finished tag:"two words"');
    expect(setFilter(query, 'is', ['open'])).toBe('slow tag:perf');
  });

  it('turns names into ids, me into my teams too, and reports what names nothing', () => {
    const { filters, unknown } = resolveSearch(
      parseSearch('board:"big roadmap" tag:perf tag:nope assignee:me priority:none'),
      names,
    );
    expect(filters).toMatchObject({
      boardIds: ['b1'],
      tagIds: ['t1'],
      assigneeIds: ['p1', 'g1'],
      priorities: ['__none'],
    });
    expect(unknown).toEqual(['tag:nope']);
  });

  it('finds a person with no display name by email', () => {
    const member = { person_id: 'p2', user_id: 'u2', display_name: null, email: 'sam@x.test' };
    const { filters, unknown } = resolveSearch(parseSearch('creator:sam@x.test'), {
      ...names,
      members: [member],
    });
    expect(filters.creatorIds).toEqual(['p2']);
    expect(unknown).toEqual([]);
  });

  it('searches saved cards by the same rules', () => {
    const card = (id: string, extra: object) => ({
      id,
      number: 1,
      title: id,
      board_id: 'b1',
      priority: null,
      created_by: null,
      resolved_at: null,
      updated_at: id,
      assignees: [],
      tags: [],
      ...extra,
    });
    const cards = [
      card('a', { number: 7 }),
      card('b', { title: 'fix 7', number: 2 }),
      card('c', { resolved_at: 'x', number: 7 }),
    ];
    const search = (query: string) =>
      searchSaved(cards, resolveSearch(parseSearch(query), names).filters).map((c) => c.id);
    expect(search('#7')).toEqual(['a', 'b']);
    expect(search('is:any #7')).toEqual(['c', 'a', 'b']);
  });
});
