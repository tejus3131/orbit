// The workspace detail poll's revision gate (card #308): the engines'
// durable poll (engine-timings POLL_MS, realtime's silent-death fallback)
// re-asked the FULL detail snapshot on every tick — nine reads and the
// whole workspace over the wire for a roster that usually has not moved.
// Like the board surface's revision-gated refresh (getBoardRevision,
// reconnect-catchup), each tick asks the O(1) cursor question first:
// migration 0132's workspace_revisions row is trigger-bumped in the same
// transaction as every workspace-topic change (A4), so an equal cursor is
// proof the last fetch is still current — the poll keeps its rhythm, the
// re-fetch is skipped, and the engine merges the snapshot it already
// holds. A moved (or unreadable — null) cursor takes the full path,
// exactly the pre-gate behavior, so the gate can never hide a change the
// cursor could not see. Every wsEngine op kind (members, roles, teams,
// tags, invites, access, policy) rides a bump trigger, and the op echo
// lands in the same transaction — the lost-echo ACK refresh still sees
// its own write as a moved cursor.
import { EMPTY_DETAIL, type WorkspaceDetail } from './types';

export function createRevisionGatedRefresh(options: {
  /** The workspace the refresh may ask about (the route's current key). */
  workspaceId: () => string;
  /** The server's current revision for a workspace — the O(1) staleness
   *  ask. Null (RLS hides the cursor row, or the read failed) has no
   *  honest answer: the full fetch owns that tick (a viewer whose access
   *  was revoked must not skip on a guess). */
  serverRevision: (workspaceId: string) => Promise<number | null>;
  /** The existing full snapshot fetch, taken only when stale. */
  fetchSnapshot: (workspaceId: string) => Promise<WorkspaceDetail | null>;
  /** The per-fetch side effects the caller owned before the gate
   *  (the cache put, the v2 fork adopt) — never runs on a skipped tick. */
  onFetched?: (workspaceId: string, snapshot: WorkspaceDetail) => void;
}): () => Promise<WorkspaceDetail> {
  // One memo per refresh closure, keyed to the workspace it was taken
  // for: the engines re-key when the route's workspace changes, and a
  // snapshot must never answer for a workspace it is not from.
  let memo: { workspaceId: string; revision: number; snapshot: WorkspaceDetail } | null = null;

  return async () => {
    const workspaceId = options.workspaceId();
    if (!workspaceId) return EMPTY_DETAIL; // pre-snapshot: the engine's quiet seed
    let revision: number | null = null;
    try {
      revision = await options.serverRevision(workspaceId);
    } catch {
      revision = null; // a failed ask degrades to the old behavior
    }
    if (
      revision !== null &&
      memo &&
      memo.workspaceId === workspaceId &&
      memo.revision === revision
    ) {
      return memo.snapshot; // unchanged: no re-fetch, the poll survives
    }
    const snapshot = await options.fetchSnapshot(workspaceId);
    if (snapshot) {
      // A change landing between the cursor read and this fetch leaves
      // the recorded cursor older than the snapshot's truth — the next
      // tick refetches once and converges (conservative, never stale).
      memo = revision !== null ? { workspaceId, revision, snapshot } : null;
      options.onFetched?.(workspaceId, snapshot);
      return snapshot;
    }
    memo = null; // not a member (or RLS-invisible): never memoize an empty answer
    return EMPTY_DETAIL;
  };
}
