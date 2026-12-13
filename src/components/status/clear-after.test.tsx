import { expect, it } from 'vitest';

import { minutesFor } from './clear-after';

it('turns a clear-after choice into minutes', () => {
  expect(minutesFor('')).toBeNull();
  expect(minutesFor('60')).toBe(60);
  expect(minutesFor('today', new Date(2026, 0, 1, 23, 30))).toBe(30);
});
