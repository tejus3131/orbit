// The board topic's arm (card #290, the flag removed by #296): the ONE
// place a composite surface chooses between the server render's v1
// producer (the boardStream liveQuery handle the route owns) and the rt
// v2 hub (lib/rt/board-topic.ts). The browser always takes the hub —
// dynamically imported, so it never rides a route chunk; the server
// document render has no transport, so the v1 producer's SSR face is the
// only one there.
//
// Async is safe at every call site: the slices await the topic accessor
// (board-slices.ts) and the chat dot awaits before its first pull, so
// the arm decision settles before either surface touches a channel.
import { isServer } from '@solidjs/web';

import type { CancelSignal } from '../cache';
import type { TopicComposite } from '../board-slices';
import type { RtRowEvent } from './connection';

export async function boardTopicArm(
  boardId: string,
  /** The server render's accessor — the consumer's own liveQuery handle. */
  v1: (id: string) => AsyncIterable<TopicComposite>,
  /** The owner's cancel — the hub's composite parks against it (#241). */
  signal: CancelSignal,
): Promise<AsyncIterable<TopicComposite>> {
  // The server document render has no transport: the v1 producer's SSR
  // face is the only one there (the v2 surface is client-only, the
  // board source's own gate).
  if (isServer) return v1(boardId);
  const hub = await import('./board-topic');
  return hub.rtV2TopicFor(boardId).composite(signal);
}

// ── the route's lazy wiring ────────────────────────────────────────────
// The controller (create-board-sync) needs four hub touches — the row
// dispatch, the gap arm, the author resolver, the retirement. All are
// lazily imported here, so the hub module stays out of the route chunk.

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

/** How many mounted surfaces show each board: the page in the middle and a
 *  right panel from another board each hold theirs (ADR-0036). */
const holders = new Map<string, number>();

/** Hold a board's cached pages while it is on screen; releasing the last
 *  hold drops them. */
export function holdRtV2Board(boardId: string): () => void {
  holders.set(boardId, (holders.get(boardId) ?? 0) + 1);
  return () => {
    const left = (holders.get(boardId) ?? 1) - 1;
    if (left > 0) holders.set(boardId, left);
    else holders.delete(boardId);
    void import('./board-topic').then((hub) => hub.retireRtV2Topics(new Set(holders.keys())));
  };
}
