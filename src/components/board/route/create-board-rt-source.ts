// The board surface's rt v2 SEAM (card #289): which source the board
// engine pulls. Flag off (`v2: false`) → the existing cached boardStream
// slice, byte-identical to today; the spike (?rt=1, a separate
// measurement flag) keeps its arm. Flag on → the SAME cachedStream
// contract — cache writes on every yield, the warm cached paint, the
// board-open mark — around the v2 transport source, which lives in
// board-rt-v2-source.ts and is DYNAMICALLY imported here: the flag is
// default-off, so the v2 module's weight never rides the /b/:boardId
// route chunk (#138's budget); cachedStream's factory accepts a
// promise-resolved iterable, so the lazy chunk's fetch is the only
// flag-on cost, paid once (module caches).
//
// The heavy module's behaviors (the transport join, the fold through the
// EXISTING vocabulary, the D2 targeted reads, the touch's card-view
// fetch, the own echo, the revision-gap catch-up, the route-leave
// lifetime) are documented there; this file holds only the seam and the
// dependency contract.
import type { BoardSnapshot, CardView } from '../../../lib/boards';
import type { BoardTopicSnapshot } from '../../../lib/boards/stream';
import type { RtClientLike } from '../../../lib/rt/connection';
import { cachedStream } from '../../../lib/cache';

/** The source's test seams (production: omitted — the transport module
 *  defaults to the shared browser client, the snapshot rides the
 *  existing server function, the view fetch rides the browser twin). */
export type RtV2BoardDeps = {
  client?: RtClientLike;
  readVersions?: (keys: string[]) => Promise<Map<string, number>>;
  authToken?: () => Promise<string | null>;
  burstMs?: number;
  rotatePollMs?: number;
  /** The initial/resync snapshot fetch — injected by the route
   *  controller (which already imports the server function; the v2
   *  module must not, per the L5 import gate, card #136). */
  fetchSnapshot?: (boardId: string) => Promise<BoardSnapshot>;
  fetchViews?: (boardId: string, cardIds: Set<string>) => Promise<CardView[]>;
};

/**
 * The route's seam (card #289): which source the board engine pulls.
 * Flag off (`v2: false`) → the existing cached boardStream slice,
 * byte-identical to today; the spike (?rt=1, a separate measurement
 * flag) keeps its arm. Flag on → the SAME cachedStream contract around
 * the v2 transport source, dynamically imported (see the header).
 */
export function boardSurfaceSource(
  boardId: string,
  boardLive: (id: string) => AsyncIterable<BoardTopicSnapshot>,
  choice: { v2: boolean; spike: boolean },
  deps: RtV2BoardDeps = {},
): AsyncIterable<BoardSnapshot> {
  if (choice.v2)
    return cachedStream(
      `board:${boardId}`,
      () => import('./board-rt-v2-source').then((m) => m.rtV2BoardSource(boardId, deps)),
      'board-revalidate',
      'board-open',
    );
  if (choice.spike) return lazySpikeSource(boardId);
  return cachedStream(
    `board:${boardId}`,
    () => boardLive(boardId),
    'board-revalidate',
    'board-open',
  );
}

/** The spike arm, lazily: the measurement source (lib/rt/source.ts and
 *  the transport module it pulls) rides the same lazy-chunk discipline
 *  as the v2 arm — the route chunk carries neither gated arm, only this
 *  seam and the gate reads. The yield* delegation preserves the inner
 *  generator's cleanup: the engine's cancel walks the delegation chain
 *  exactly as it walked the bare generator before (no cancel method on
 *  either — the pre-#241 shape, unchanged). */
async function* lazySpikeSource(boardId: string): AsyncGenerator<BoardSnapshot> {
  const { rtBoardSource } = await import('../../../lib/rt/source');
  yield* rtBoardSource(boardId);
}
