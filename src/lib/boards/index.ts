// Orbit board data layer: server functions the UI calls directly.
//
// Reads run through the request-scoped Supabase client, so RLS decides
// what each caller sees (boards: only memberships; cards: only member
// boards). Mutations validate server-side, then log an activity row —
// the human-readable audit trail. The per-board REVISION lives in
// board_revisions (migration 0032): a trigger bumps it in the same
// transaction as every board-scoped change, which the live stream
// carries so clients can tell when a change has been echoed by the
// database.
//
// The module is split by domain (card #137): types and shared helpers
// first, then reads, the live producers, and one file per mutation
// domain. This barrel re-exports the public surface — importers keep
// using `~/lib/boards` unchanged.
export type { BoardSummary, ListRow, CardRow, TagView, CardView, BoardSnapshot } from './types';
export type { BoardAccessInfo, BoardsSnapshot } from './read';
export {
  EMPTY_BOARDS,
  getBoards,
  getBoardsSnapshot,
  getBoardSnapshot,
  getBoardRevision,
  getWorkspaceBoardList,
} from './read';
export type { BoardTopicSnapshot } from './seed';
export { boardsSeed, boardSeed } from './seed';
export {
  createBoard,
  updateBoard,
  deleteBoard,
  retireBoard,
  reviveBoard,
  provisionalBoard,
} from './board';
export type { ListPatch } from './lists';
export { createList, updateList, moveList, deleteList } from './lists';
export {
  createCard,
  updateCard,
  findOrCreateTag,
  markCard,
  resolveCard,
  unresolveCard,
  moveCard,
} from './cards';
export type { CommentRow } from './comments';
export {
  getCardComments,
  addComment,
  answerQuestion,
  editComment,
  deleteComment,
} from './comments';
export type { BoardMessageRow } from './chat';
export {
  chatSeq,
  getBoardChatSnapshot,
  getBoardChatPage,
  postBoardMessage,
  editBoardMessage,
  deleteBoardMessage,
} from './chat';
export type { CardEventRow } from './events';
export { getCardEvents } from './events';
export type { CrossCard, SearchHit } from './search';
export { getCrossBoardCards, searchCards } from './search';
export { getNotes, setNotes } from './notes';
export type { AgentNotes, NotesSubject } from './notes';
