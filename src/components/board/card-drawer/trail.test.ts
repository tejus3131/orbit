import { expect, it } from 'vitest';

import type { CardEventRow } from '../../../lib/boards';
import { trailLines } from './trail';

let id = 0;
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();
const row = (kind: string, created_at: string, over: Partial<CardEventRow> = {}): CardEventRow => ({
  id: ++id,
  kind,
  detail: {},
  actor_id: 'p1',
  created_at,
  agent: true,
  connection_name: null,
  ...over,
});
const chat = { detail: { where: 'chat', board_id: 'b1' } };

it('reads newest first, by day, and says who once', () => {
  const lines = trailLines([
    row('created', at(24, 9)),
    row('moved', at(24, 9, 5)),
    row('resolved', at(25, 8)),
  ]);
  expect(lines.map((l) => [l.row.kind, l.day, l.lead])).toEqual([
    ['resolved', true, true],
    ['moved', true, true],
    ['created', false, false],
  ]);
});

it('says who again for another hand, another connection or after a pause', () => {
  const leads = (second: CardEventRow) =>
    trailLines([row('created', at(24, 9)), second]).map((l) => l.lead);
  expect(leads(row('moved', at(24, 9, 1)))).toEqual([true, false]);
  expect(leads(row('moved', at(24, 9, 1), { agent: false }))).toEqual([true, true]);
  expect(leads(row('moved', at(24, 9, 1), { connection_name: 'Work' }))).toEqual([true, true]);
  expect(leads(row('moved', at(24, 11)))).toEqual([true, true]);
});

it('folds the same mention again, not one from elsewhere', () => {
  const lines = trailLines([
    row('mentioned', at(24, 9), chat),
    row('mentioned', at(24, 9, 1), chat),
    row('mentioned', at(24, 9, 2), chat),
    row('mentioned', at(24, 9, 3), { detail: { where: 'chat', board_id: 'b2' } }),
  ]);
  expect(lines.map((l) => l.count)).toEqual([1, 3]);
});

it('shows edits in a row as one change, first text to last', () => {
  const edit = (from: string, to: string, minute: number) =>
    row('description', at(24, 9, minute), { detail: { from, to } });
  const [line, ...rest] = trailLines([edit('a', 'b', 0), edit('b', 'c', 1), edit('c', 'd', 2)]);
  expect(rest).toEqual([]);
  expect(line!.row.detail).toEqual({ from: 'a', to: 'd' });
});
