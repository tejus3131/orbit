// The Orbit sync engine, split by domain (card #137): the shared
// vocabulary (types.ts), the app-wide pending-op count (pending-count.ts),
// the board fold (board.ts), the generic engine core — engine.ts plus its
// split modules (engine-context/-stream/-dispatch/-sweep/-timings).
// This barrel re-exports the public surface — importers keep using
// `~/lib/sync` unchanged.
export type { Engine, OpSpec, PendingOp, SyncStatus } from './types';
export { ACCESS_ENTITY, BOARD_ENTITY, cardGuard, guardEntity, listGuard, tagGuard } from './types';
export { pendingOpCount, onPendingOpCountChange } from './pending-count';
export { isDocumentRender } from './render-mode';
export { createEngine } from './engine';
export { createBoardEngine } from './board';
