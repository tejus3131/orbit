// The board topic's flag arm (card #290): the ONE place a composite
// surface chooses between the v1 producer (the boardStream liveQuery
// handle the route owns) and the rt v2 hub (lib/rt/board-topic.ts).
// The flag is read FIRST and the hub is dynamically imported ONLY on
// the flag-on branch — with rt_v2_board off nothing of the v2 half is
// ever loaded or touched (A7: the v1 path is byte-identical, the flag
// read is the only extra code it runs; ADR-17: a pending snapshot
// serves the registry's fallback, never a guess).
//
// Async is safe at every call site: the slices await the topic accessor
// (board-slices.ts) and the chat dot awaits before its first pull, so
// the arm decision settles before either surface touches a channel.
import { isServer } from '@solidjs/web';

import type { CancelSignal } from '../cache';
import { flagValue, getFlagSnapshot } from '../flags/snapshot';
import type { TopicComposite } from '../board-slices';
import type { RtRowEvent } from './connection';

export async function boardTopicArm(
  boardId: string,
  /** The v1 accessor — the consumer's own liveQuery handle, untouched. */
  v1: (id: string) => AsyncIterable<TopicComposite>,
  /** The owner's cancel — the hub's composite parks against it (#241). */
  signal: CancelSignal,
): Promise<AsyncIterable<TopicComposite>> {
  // The server document render has no transport: the v1 producer's SSR
  // face is the only one there (the v2 surface is client-only, the
  // board source's own gate).
  if (isServer) return v1(boardId);
  const snapshot = await Promise.resolve(getFlagSnapshot()).catch(() => undefined);
  if (!flagValue(snapshot, 'rt_v2_board')) return v1(boardId);
  const hub = await import('./board-topic');
  return hub.rtV2TopicFor(boardId).composite(signal);
}

// ── the route's lazy wiring ────────────────────────────────────────────
// The controller (create-board-sync) needs four hub touches — the row
// dispatch, the gap arm, the author resolver, the retirement. All are
// lazily imported here, so with the flag off the hub module is never
// even fetched (the dispatch only fires while the v2 transport runs,
// which only happens flag-on).

/** The row dispatch the board source's deps carry — rows land in the
 *  board's hub once a first import resolves (microtask FIFO keeps
 *  batch order; the transport's own 80 ms burst coalesces the rest). */
export function rtV2RowDispatch(boardId: string): (rows: RtRowEvent[]) => void {
  return (rows) => {
    void import('./board-topic').then((hub) => hub.rtV2TopicFor(boardId).onRows(rows));
  };
}

/** The revision gap's arm for the hub's pages. */
export function rtV2GapArm(boardId: string): () => void {
  return () => {
    void import('./board-topic').then((hub) => hub.rtV2TopicFor(boardId).invalidate());
  };
}

/** The author-face resolver, registered from the route's entity store
 *  roster (the hub falls back to its one targeted profiles read). */
export function setRtV2AuthorFaceResolver(
  resolve: (
    userId: string,
  ) => { display_name: string | null; avatar_url: string | null } | undefined,
): void {
  void import('./board-topic').then((hub) => hub.setRtV2AuthorResolver(resolve));
}

/** The board route's leave/switch: drop the cached pages. */
export function retireRtV2BoardTopics(except?: string): void {
  void import('./board-topic').then((hub) => hub.retireRtV2Topics(except));
}
