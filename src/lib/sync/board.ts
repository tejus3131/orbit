// The board fold (#137 split): mergeBoardSnapshot plus the board engine
// factory — the seam the entity-store work (#134) replaces when payloads
// move to entity keys.

import type { Accessor } from 'solid-js';

import type { BoardSnapshot } from '../boards';
import { createEngine } from './engine';
import { ACCESS_ENTITY, BOARD_ENTITY, cardGuard, listGuard } from './types';
import type { Engine } from './types';
import { createNewestCards } from './newest-cards';

/** True when both arrays hold the same item identities, same order. */
function sameItems<T>(a: T[], b: T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** Merge two keyed row lists: server rows first, guarded locals appended.
 * Identity-stable: a server row whose content matches the row already in
 * the view keeps the EXISTING object, so `<For>` (keyed by reference)
 * reuses its DOM instead of recreating every row on each emission — the
 * wire delivers fresh objects for unchanged rows too.
 *
 * Snapshot-isolated: a row ENTERING the view is a shallow copy, never the
 * wire's own object. The store would otherwise share row references with
 * the wire snapshot, and an in-place local edit (a card move during its
 * op's flight) would mutate the durable snapshot itself — poisoning every
 * later re-merge into "confirming" the local edit instead of reverting
 * it. Rows are flat DB rows; a spread copies them whole.
 */
function mergeRows<T extends { id: string }>(
  local: T[],
  server: T[],
  keep: ReadonlySet<string>,
  /** The entity guard key for a durable row (#134): an op guards the
   *  store row it owns under `type:<id>`, and the same key protects the
   *  view row (local-wins-until-echo). Temp ids guard raw — the
   *  provisional row answers to the temp id itself. */
  guardKey: (id: string) => string,
): T[] {
  // A guarded provisional row whose create has landed is the same row
  // under its durable id (matched by the create's stamp): keeping it and
  // adding the server's copy showed one card twice for as long as
  // anything queued behind the create held its temp id.
  const stampOf = (row: T) => (row as { client_op?: string | null }).client_op;
  const landed = new Map(server.filter((row) => stampOf(row)).map((row) => [stampOf(row), row]));
  const kept = local
    .filter((row) => keep.has(row.id) || keep.has(guardKey(row.id)))
    .map((row) => {
      const durable = stampOf(row) ? landed.get(stampOf(row)) : undefined;
      if (!durable || durable.id === row.id) return row;
      // The local values stay (an edit may still be queued); the server
      // supplies the identity and the number the temp row never had.
      const { number } = durable as { number?: number | null };
      return { ...row, id: durable.id, ...(number != null ? { number } : {}) };
    });
  const keptIds = new Set(kept.map((row) => row.id));
  const prev = new Map(local.map((row) => [row.id, row]));
  return [
    ...server
      .filter((row) => !keptIds.has(row.id))
      .map((row) => {
        const old = prev.get(row.id);
        return old && JSON.stringify(old) === JSON.stringify(row) ? old : { ...row };
      }),
    ...kept,
  ];
}

/** The board engine: the original snapshot shape + its merge. */
export function createBoardEngine(
  /** May return a promise (the engine's pull awaits it): a source
   *  whose arm depends on an async evaluation (the board surface's
   *  flag, #289) resolves before the stream consumes it. */
  streamSource: (
    boardId: string,
  ) => AsyncIterable<BoardSnapshot> | Promise<AsyncIterable<BoardSnapshot>>,
  boardId: Accessor<string>,
  empty: BoardSnapshot,
  status?: () => string,
  refresh?: () => Promise<BoardSnapshot>,
  /** Normalize each durable snapshot into the L2 entity store. `keep`
   *  is the engine's in-flight guard set (#243): a guarded row is newer
   *  than the snapshot's — the op already wrote the store. */
  ingest?: (snapshot: BoardSnapshot, keep: ReadonlySet<string>) => void,
): Engine<BoardSnapshot> {
  return createEngine<BoardSnapshot>({
    streamSource,
    key: boardId,
    empty,
    clone: (snapshot) => ({
      ...snapshot,
      lists: snapshot.lists.slice(),
      cards: snapshot.cards.slice(),
    }),
    merge: mergeBoardSnapshot,
    admit: createNewestCards(),
    ...(status ? { status } : {}),
    ...(refresh ? { refresh } : {}),
    ...(ingest ? { ingest } : {}),
  });
}

/** Fold a durable board snapshot into the view (server state minus guards). */
function mergeBoardSnapshot(
  draft: BoardSnapshot,
  snapshot: BoardSnapshot,
  keep: ReadonlySet<string>,
) {
  const lists = mergeRows(draft.lists, snapshot.lists, keep, listGuard).sort(
    (a, b) => a.position - b.position,
  );
  const listIndex = new Map(lists.map((list, index) => [list.id, index]));
  const cards = mergeRows(draft.cards, snapshot.cards, keep, cardGuard).sort(
    (a, b) =>
      (listIndex.get(a.list_id) ?? 0) - (listIndex.get(b.list_id) ?? 0) || a.position - b.position,
  );
  draft.board = keep.has(BOARD_ENTITY)
    ? draft.board
    : // Snapshot-isolated AND identity-stable: swap the board row only
      // when its content changed, and always as a copy — an in-place
      // rename during an op's flight must not poison the wire snapshot.
      JSON.stringify(draft.board) === JSON.stringify(snapshot.board)
      ? draft.board
      : { ...snapshot.board };
  if (!sameItems(draft.lists, lists)) draft.lists = lists;
  if (!sameItems(draft.cards, cards)) draft.cards = cards;
  draft.revision = snapshot.revision;
  draft.myAccess = keep.has(ACCESS_ENTITY) ? draft.myAccess : snapshot.myAccess;
  // "No access" is durable truth (RLS hides the row) — but hold it while a
  // provisional access change is pending, exactly like myAccess, so a
  // stale pre-grant snapshot can't bounce a just-granted viewer back.
  draft.denied = keep.has(ACCESS_ENTITY) ? draft.denied : snapshot.denied;
}
