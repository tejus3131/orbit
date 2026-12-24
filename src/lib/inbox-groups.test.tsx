import { describe, expect, it } from 'vitest';

import { crowdLine, groupRows, matchesFilter, shortAge } from './inbox-groups';
import type { NotificationRow } from './notifications';

const row = (id: string, over: Partial<NotificationRow>): NotificationRow =>
  ({
    id,
    kind: 'comment',
    card_id: 'c1',
    board_id: 'b1',
    card_number: 12,
    board_name: 'Roadmap',
    actor_name: 'Asha',
    ...over,
  }) as NotificationRow;

describe('inbox groups', () => {
  it('folds one thing into one item and keeps answers separate', () => {
    const groups = groupRows([
      row('1', {}),
      row('2', { kind: 'mention', actor_name: 'Ben' }),
      row('3', { kind: 'access_request' }),
      row('4', { kind: 'chat', card_id: null }),
      row('5', { kind: 'invite', card_id: null, board_id: null }),
    ]);
    expect(groups.map((g) => g.rows.map((r) => r.id))).toEqual([['1', '2'], ['3'], ['4'], ['5']]);
    expect(crowdLine(groups[0]!, null)).toBe('Asha and 1 more on #12');
    expect(crowdLine(groups[1]!, null)).toBeNull();
    const mine = row('6', { agent: true, actor_id: 'me', actor_name: 'Me' });
    expect(crowdLine({ key: 'c1', rows: [mine, row('7', {})] }, 'me')).toBe(
      'Your agent and 1 more on #12',
    );
  });

  it('filters by kind', () => {
    expect(matchesFilter(row('1', {}), 'all')).toBe(true);
    expect(matchesFilter(row('1', {}), 'mentions')).toBe(false);
    expect(matchesFilter(row('1', { kind: 'access_granted' }), 'requests')).toBe(true);
  });

  it('says how old in one short word', () => {
    const now = Date.parse('2026-12-13T12:00:00Z');
    expect(shortAge('2026-12-13T11:59:30Z', now)).toBe('now');
    expect(shortAge('2026-12-13T11:15:00Z', now)).toBe('45m');
    expect(shortAge('2026-12-10T12:00:00Z', now)).toBe('3d');
  });
});
