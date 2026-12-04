// The sync status chip's state derivation (#146): one pure place
// decides what the board header's chip says from three honest inputs —
// this surface's pending ops, the failures tray's unresolved count and
// the combined connectivity verdict. Pure on purpose: the chip renders
// it, the playground pins it and the tests drive it without an engine.
import type { Connectivity } from './offline-state';

export type SyncChipState =
  | { kind: 'failed'; count: number }
  | { kind: 'syncing'; count: number }
  | { kind: 'offline'; count: number }
  | { kind: 'synced' };

/** The chip's one-line verdict. Priority: failures (the user must act)
 * beat pending beats quiet. `Offline · N pending` only reads a true
 * offline verdict — degraded keeps `Syncing N…`, because the queue is
 * still trying and the banner carries the weak-connection nuance. */
export function syncChipState(input: {
  failed: number;
  pending: number;
  connectivity: Connectivity;
}): SyncChipState {
  if (input.failed > 0) return { kind: 'failed', count: input.failed };
  if (input.pending > 0) {
    return input.connectivity === 'offline'
      ? { kind: 'offline', count: input.pending }
      : { kind: 'syncing', count: input.pending };
  }
  return { kind: 'synced' };
}
