import { describe, expect, it } from 'vitest';

import type { BoardMessageRow } from '../../lib/boards';
import { CHAT_PAGE } from '../../lib/earlier';
import { foldMessages } from './source';

const row = (seq: number, body = '') => ({ id: `m${seq}`, seq, body }) as BoardMessageRow;
const seqs = (list: BoardMessageRow[]) => list.map((one) => one.seq);

describe('foldMessages', () => {
  it('adds, changes and removes only what was asked for', () => {
    const list = [row(1), row(2), row(3)];
    const next = foldMessages(list, ['m2', 'm3', 'm4'], [row(4), row(2, 'edited')]);
    expect(seqs(next)).toEqual([1, 2, 4]);
    expect(next[1]!.body).toBe('edited');
  });

  it('keeps the newest page a page, without older messages', () => {
    const list = Array.from({ length: CHAT_PAGE }, (_, at) => row(at + 11));
    const next = foldMessages(list, ['m5', 'mnew'], [row(5), row(CHAT_PAGE + 11)]);
    expect(next).toHaveLength(CHAT_PAGE);
    expect(next[0]!.seq).toBe(12);
  });
});
