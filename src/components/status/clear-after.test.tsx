import { expect, it } from 'vitest';

import { afterLabel, endFor, firstTimes, minutesFor, momentLabel, readTimes } from './clear-after';

it('turns a clear-after choice into minutes', () => {
  expect(minutesFor('')).toBeNull();
  expect(minutesFor('60')).toBe(60);
  expect(minutesFor('today', new Date(2026, 0, 1, 23, 30))).toBe(30);
  const now = new Date(2026, 0, 1, 12);
  expect(minutesFor('keep', now, new Date(2026, 0, 1, 13).toISOString())).toBe(60);
});

it('ends the week with Sunday', () => {
  // 1 January 2026 is a Thursday.
  expect(minutesFor('week', new Date(2026, 0, 1, 23))).toBe(60 + 3 * 1440);
  expect(minutesFor('week', new Date(2026, 0, 4, 23))).toBe(60);
  expect(afterLabel('week')).toBe('This week');
});

it('reads a chosen start and end', () => {
  const now = new Date(2026, 0, 1, 22, 2, 30);
  const { start, end } = firstTimes(now);
  expect([start, end]).toEqual([
    { date: '2026-01-01', time: '22:02' },
    { date: '2026-01-02', time: '23:00' },
  ]);
  const until = new Date(2026, 0, 2, 23).toISOString();
  expect(readTimes(start, end, now)).toEqual({ startsAt: null, clearAt: until });
  expect(readTimes({ ...start, time: '22:03' }, end, now)).toEqual({
    startsAt: new Date(2026, 0, 1, 22, 3).toISOString(),
    clearAt: until,
  });
  expect(readTimes(end, start, now)).toHaveProperty('problem');
  expect(readTimes({ ...start, time: '' }, end, now)).toHaveProperty('problem');
  expect(readTimes({ ...start, time: '10:00' }, { ...start, time: '11:00' }, now)).toEqual({
    problem: 'The end has already passed.',
  });
});

it('says a moment the way people do', () => {
  const now = new Date(2026, 0, 1, 12);
  expect(momentLabel(new Date(2026, 0, 1, 23).toISOString(), now)).toMatch(/^today, /);
  expect(momentLabel(new Date(2026, 0, 2, 1).toISOString(), now)).toMatch(/^tomorrow, /);
  expect(momentLabel(new Date(2026, 0, 5, 9).toISOString(), now)).toMatch(/5/);
});

it('takes the end along when the start passes it', () => {
  const start = { date: '2027-01-04', time: '09:00' };
  const end = { date: '2027-01-05', time: '10:00' };
  expect(endFor(start, end, { date: '2027-01-30', time: '09:00' })).toEqual({
    date: '2027-01-31',
    time: '10:00',
  });
  expect(endFor(start, end, { date: '2027-01-05', time: '09:00' })).toBe(end);
});
