// The workspace detail engines' poll refresh (card #308): the L3 wrapper
// the routes' wiring files consume — the gate's cursor ask rides
// getWorkspaceRevision and the full path rides getWorkspaceSnapshot, so
// the component layer imports neither server fn (L5's import gate: the
// wiring files' allow-list entries shrink to the streams they still
// bind). The gate itself is revision-gate.ts; this module only names the
// two server reads.
import { getWorkspaceRevision, getWorkspaceSnapshot } from './queries';
import { createRevisionGatedRefresh } from './revision-gate';
import type { WorkspaceDetail } from './types';

export function createDetailPollRefresh(deps: {
  /** The workspace the refresh may ask about (the route's current key). */
  workspaceId: () => string;
  /** Per-fetch side effects the caller owned before the gate (the cache
   *  put, the v2 fork adopt) — never runs on a skipped tick. */
  onFetched?: (workspaceId: string, snapshot: WorkspaceDetail) => void;
}): () => Promise<WorkspaceDetail> {
  return createRevisionGatedRefresh({
    workspaceId: deps.workspaceId,
    serverRevision: (id) => getWorkspaceRevision(id),
    fetchSnapshot: (id) => getWorkspaceSnapshot(id),
    onFetched: deps.onFetched,
  });
}
