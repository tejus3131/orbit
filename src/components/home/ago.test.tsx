import { expect, test } from 'vitest';

import { ago } from './ago';

test('ages read short', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  expect(ago('2026-12-13T12:00:00Z', now)).toBe('now');
  expect(ago('2026-12-13T11:55:00Z', now)).toBe('5m');
  expect(ago('2026-12-13T09:00:00Z', now)).toBe('3h');
  expect(ago('2026-12-11T12:00:00Z', now)).toBe('2d');
});
