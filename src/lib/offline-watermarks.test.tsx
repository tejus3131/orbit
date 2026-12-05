// #149 — the per-board last-synced watermark survives a reload: offline
// is exactly when a reload happens, and the chip's "Synced HH:MM" must
// survive it. Only ids and timestamps persist — never board content.
// jsdom (the client project) so localStorage exists; the server project
// imports the same module under isServer, where both walks no-op.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Watermarks = typeof import('./board-watermarks');

async function fresh(): Promise<Watermarks> {
  vi.resetModules();
  return import('./board-watermarks');
}

describe('board watermarks persist across a reload (#149)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('markBoardSynced writes the row to localStorage, boardWatermark reads it', async () => {
    const state = await fresh();
    state.markBoardSynced('board-1', 7);
    expect(state.boardWatermark('board-1')).toEqual({
      revision: 7,
      at: expect.any(Number),
    });
    const rows = JSON.parse(localStorage.getItem('orb-board-watermarks') ?? '[]') as [
      string,
      { revision: number },
    ][];
    expect(rows).toEqual([['board-1', { revision: 7, at: expect.any(Number) }]]);
  });

  it('a fresh module load (a reload) reads the saved stamps back', async () => {
    const first = await fresh();
    first.markBoardSynced('board-1', 3);
    const second = await fresh();
    expect(second.boardWatermark('board-1')?.revision).toBe(3);
  });

  it('an older or equal revision never regresses the stamp', async () => {
    const state = await fresh();
    state.markBoardSynced('board-1', 5);
    const at = state.boardWatermark('board-1')?.at;
    state.markBoardSynced('board-1', 5);
    state.markBoardSynced('board-1', 2);
    expect(state.boardWatermark('board-1')).toEqual({ revision: 5, at });
  });

  it('the saved list stays bounded, newest stamps kept', async () => {
    const state = await fresh();
    // One burst: every stamp lands in the same millisecond, so the cap
    // must keep the most recently OPENED boards, not a stable-sort's
    // first twenty.
    for (let i = 0; i < 25; i++) state.markBoardSynced(`board-${i}`, 1);
    const rows = JSON.parse(localStorage.getItem('orb-board-watermarks') ?? '[]') as [
      string,
      { revision: number },
    ][];
    expect(rows.length).toBeLessThanOrEqual(20);
    expect(rows.some(([boardId]) => boardId === 'board-24')).toBe(true);
    expect(rows.some(([boardId]) => boardId === 'board-0')).toBe(false);
  });

  it('corrupt storage reads as no stamps, never a crash', async () => {
    localStorage.setItem('orb-board-watermarks', 'not json{');
    const state = await fresh();
    expect(state.boardWatermark('board-1')).toBeNull();
  });
});
