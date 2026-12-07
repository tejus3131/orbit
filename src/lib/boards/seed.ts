// The server render's first values (card #296). The v1 per-viewer `live()`
// producers (boardStream, boardsStream) are gone: the browser's live path
// is the rt v2 hub, so what the server document render still needs is ONE
// value per surface — the current snapshot, read once under the request's
// own session, then the stream ends (a render has no socket to keep).
// Each seed is the existing server read, wrapped as the one-value async
// iterable the engines already consume; `status` is the stand-in for the
// wire word the old liveQuery handle spoke ('connected': there is no wire
// to lose — freshness is the engines' durable poll plus the v2 hub).
import type { BoardsSnapshot } from './read';
import { getBoardSnapshot, getBoardsSnapshot } from './read';
import { getBoardChatSnapshot } from './chat';
import type { BoardMessageRow } from './chat';
import type { CommentRow } from './comments';
import type { CardEventRow } from './events';
import type { BoardSnapshot } from './types';

/**
 * The board TOPIC's composite (phase 4, ADR-3): the board snapshot plus
 * the chat page and the burst digests every board-scoped surface
 * consumes. In the browser the rt v2 hub builds it (lib/rt/board-topic);
 * the server render seeds it once, below.
 */
export type BoardTopicSnapshot = BoardSnapshot & {
  /** The board chat's latest page (the old boardChatStream slice). */
  chat: BoardMessageRow[];
  /**
   * The burst's comment pages: every card whose comments changed, its
   * latest 30 (the drawer page shape). Burst-scoped, not cumulative —
   * the client projections keep their own accumulated page. Cards from
   * other boards (the card-side channel hears them) never enter.
   */
  commentPages: Record<string, CommentRow[]>;
  /**
   * The burst's new event rows, decoded from the payload — rows ship
   * (ADR-3), no re-query. Append-only log: INSERT is the whole story.
   * card_id rides along (the channel is board-scoped, the client slice
   * is per-card).
   */
  newEvents: Array<CardEventRow & { card_id: string | null }>;
};

/** The boards list (dashboard) as a one-value source. */
export const boardsSeed = Object.assign(
  async function* (): AsyncGenerator<BoardsSnapshot> {
    yield await getBoardsSnapshot();
  },
  { status: () => 'connected' as const },
);

/** One board's composite as a one-value source: the snapshot and its chat
 *  page; the digests start empty (nothing has burst yet). */
export const boardSeed = Object.assign(
  async function* (boardId: string): AsyncGenerator<BoardTopicSnapshot> {
    const [board, chat] = await Promise.all([
      getBoardSnapshot(boardId),
      getBoardChatSnapshot(boardId),
    ]);
    yield { ...board, chat, commentPages: {}, newEvents: [] };
  },
  { status: (_boardId?: string) => 'connected' as const },
);
