import { expect, it } from 'vitest';

import { healthSince } from './health';

const none = { joins: 0, joinMs: 0, events: 0, snapshots: 0, bytes: 0, decodeMisses: 0, foldMs: 0 };
const now = {
  joins: 2,
  joinMs: [100, 300],
  events: 5,
  snapshots: 1,
  bytes: 900,
  decodeMisses: 0,
  foldMs: [4, 9, 6],
};

it('says what live updates did since the last look', () => {
  expect(healthSince(none, now)).toEqual({
    joins: 2,
    updates: 5,
    snapshots: 1,
    bytes: 900,
    unreadable: 0,
    join_p50_ms: 100,
    join_max_ms: 300,
    apply_p50_ms: 6,
    apply_max_ms: 9,
  });
});

it('says nothing when nothing happened, and no old times twice', () => {
  const seen = { ...now, joinMs: 2, foldMs: 3 };
  expect(healthSince(seen, now)).toBeNull();
  expect(healthSince(seen, { ...now, events: 6 })).toMatchObject({ updates: 1 });
  expect(healthSince(seen, { ...now, events: 6 })).not.toHaveProperty('apply_p50_ms');
});

it('still describes the newest ones when the lists are full', () => {
  const full = { ...now, joins: 502, joinMs: [...Array<number>(499).fill(10), 80] };
  const seen = { ...now, joins: 501, joinMs: 500, foldMs: 3 };
  expect(healthSince(seen, full)).toMatchObject({ joins: 1, join_max_ms: 80 });
});
