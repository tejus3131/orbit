import { describe, expect, it } from 'vitest';

import type { BoardSnapshot } from '../boards';
import { createNewestCards } from './newest-cards';

const snapshot = (listId: string, updatedAt: string) =>
  ({ cards: [{ id: 'c1', list_id: listId, updated_at: updatedAt }] }) as unknown as BoardSnapshot;

const listOf = (value: BoardSnapshot) => value.cards[0]!.list_id;

describe('createNewestCards', () => {
  it('keeps the newer place when an older snapshot arrives late', () => {
    const admit = createNewestCards();
    admit(snapshot('done', '2026-12-08T10:00:05+00:00'));
    expect(listOf(admit(snapshot('ideas', '2026-12-08T10:00:01+00:00')))).toBe('done');
  });

  it('takes anything newer or equally new', () => {
    const admit = createNewestCards();
    admit(snapshot('ideas', '2026-12-08T10:00:01+00:00'));
    expect(listOf(admit(snapshot('next', '2026-12-08T10:00:02+00:00')))).toBe('next');
    expect(listOf(admit(snapshot('done', '2026-12-08T10:00:02+00:00')))).toBe('done');
  });

  it('returns the same object when nothing is stale', () => {
    const admit = createNewestCards();
    const value = snapshot('ideas', '2026-12-08T10:00:01+00:00');
    expect(admit(value)).toBe(value);
  });
});
