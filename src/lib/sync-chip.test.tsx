// #146's chip derivation, pinned: the four states, their priority, and
// that parked ops stay visibly pending while offline.
import { describe, expect, it } from 'vitest';

import { syncChipState } from './sync-chip';

describe('syncChipState (#146)', () => {
  it('nothing pending and nothing failed is the quiet synced state', () => {
    expect(syncChipState({ failed: 0, pending: 0, connectivity: 'online' })).toEqual({
      kind: 'synced',
    });
  });

  it('in-flight ops while reachable read Syncing N — online AND degraded (the queue is still trying)', () => {
    expect(syncChipState({ failed: 0, pending: 1, connectivity: 'online' })).toEqual({
      kind: 'syncing',
      count: 1,
    });
    expect(syncChipState({ failed: 0, pending: 3, connectivity: 'degraded' })).toEqual({
      kind: 'syncing',
      count: 3,
    });
  });

  it('in-flight ops while offline read Offline · N pending — parked work must not look synced', () => {
    expect(syncChipState({ failed: 0, pending: 2, connectivity: 'offline' })).toEqual({
      kind: 'offline',
      count: 2,
    });
  });

  it('failures win over pending, online or offline — the user must act', () => {
    expect(syncChipState({ failed: 2, pending: 5, connectivity: 'online' })).toEqual({
      kind: 'failed',
      count: 2,
    });
    expect(syncChipState({ failed: 1, pending: 4, connectivity: 'offline' })).toEqual({
      kind: 'failed',
      count: 1,
    });
  });

  it('offline with an empty queue is still just synced — the banner owns the offline verdict', () => {
    expect(syncChipState({ failed: 0, pending: 0, connectivity: 'offline' })).toEqual({
      kind: 'synced',
    });
  });
});
