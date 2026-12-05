// The persisted board outbox (card #144's controller), split by concern
// (card #137): the send rebuilds (sends.ts), the engine-op spec builders
// (spec.ts) and the controller itself (controller.ts). This barrel
// re-exports the public surface — importers keep using `~/lib/board-outbox`
// (and `./board-outbox`) unchanged.
export type { CardSends } from './sends';
export { sendFor } from './sends';
export type { BoardOutbox } from './spec';
export { cardOpSpec, expectedGuard } from './spec';
export { createBoardOutbox, type LockManagerLike } from './controller';
export { isTransportError } from '../outbox-authors';
