import { expect, it } from 'vitest';

import { mayHaveEarlier } from './earlier';

it('a window that is not full has nothing above it', () => {
  expect(mayHaveEarlier(0, 30, undefined)).toBe(false);
  expect(mayHaveEarlier(9, 30, { seq: 4 })).toBe(false);
  expect(mayHaveEarlier(30, 30, { seq: 4 })).toBe(true);
});

it('a full window that starts at the first row has nothing above it', () => {
  expect(mayHaveEarlier(30, 30, { seq: 1 })).toBe(false);
  expect(mayHaveEarlier(100, 100, { kind: 'created' })).toBe(false);
  expect(mayHaveEarlier(100, 100, { kind: 'moved' })).toBe(true);
});
