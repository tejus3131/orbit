// Extracted from the board route (card #137): the board engine and its
// live plumbing — the shared live channel, the entity store, the
// persisted outbox, the failures tray, the comment bus, the author op
// path (runOp) and the presence channel. A helper module (not a
// component) so the route stays a wiring file (L5 rule 6); it is called
// synchronously from the route's setup, so every signal/effect/memo
// keeps the owner and creation order it always had.
import { liveQuery, useLocation, useNavigate, type RouteProps } from '@solidjs/router';
import { createEffect, createMemo, createSignal, onCleanup, untrack } from 'solid-js';
import { isServer } from '@solidjs/web';

import { flagValue, getFlagSnapshot, type FlagSnapshot } from '../../../lib/flags/snapshot';
import { boardSurfaceSource } from './create-board-rt-source';

import { noteEngagementEdit } from '../../InstallCard';
import { useEntities } from '../../../lib/entity-store';
import {
  retireRtV2BoardTopics,
  rtV2RowDispatch,
  rtV2GapArm,
  setRtV2AuthorFaceResolver,
} from '../../../lib/rt/topic-arm';
import { perfTrack } from '../../../lib/perf';
import { cacheGet, cachePut } from '../../../lib/cache';
import { signInHref } from '../../../lib/next-path';
import { homeLandingPending } from '../../../lib/session-events';
import { trackRecentBoard, warmBoardActive } from '../../../lib/prefetch';
import { markBoardSynced } from '../../../lib/board-watermarks';
import { catchUpOnWake } from '../../../lib/reconnect-catchup';
import { createBoardPresence } from '../../../lib/presence';
import { createBoardOutbox } from '../../../lib/board-outbox';
import { useOpFailures } from '../../../lib/op-failures';
import { refusedOffline } from '../../OfflineToast';
import { getMe } from '../../../lib/auth';
import {
  addComment,
  boardStream,
  createCard,
  createList,
  deleteList,
  getBoardRevision,
  getBoardSnapshot,
  moveCard as moveCardServer,
  resolveCard as resolveCardServer,
  unresolveCard as unresolveCardServer,
  updateBoard as updateBoardServer,
  updateCard as updateCardServer,
  updateList as updateListServer,
  type BoardSnapshot,
} from '../../../lib/boards';
import {
  applyBoardOp,
  echoBoardOp,
  guardsFor,
  OPS_KNOWN,
  tempIdsFor,
  type BoardOpPayload,
} from '../../../lib/board-ops';
import { createBoardEngine } from '../../../lib/sync';
import { rtSpikeEnabled } from '../../../lib/rt/gate';
import { refreshOnJoin } from '../../../lib/join-refresh';

const EMPTY: BoardSnapshot = {
  board: {
    id: '',
    name: '',
    owner_id: '',
    workspace_id: null,
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: [],
  cards: [],
  revision: 0,
  myAccess: null,
  denied: false,
};

/** A comment op payload (the drawer's engine consumes these too). */
export type CommentOp = Extract<BoardOpPayload, { kind: 'comment-created' }>;

/** What the open drawer hears from the board relay: a comment op, or the
 *  failure of one (both engines' predictions drop under the same id). */
export type CommentBusEvent =
  { type: 'op'; payload: CommentOp; opId: string } | { type: 'fail'; opId: string };

/** The live feed from the board relay into the open drawer's comment
 *  engine (see createBoardSync). */
export type CommentBus = {
  emit: (payload: CommentOp, opId: string) => void;
  emitFail: (opId: string) => void;
  on: (listener: (event: CommentBusEvent) => void) => () => boolean;
};

export function createBoardSync(props: RouteProps<'/b/:boardId'>) {
  const location = useLocation();
  // liveQuery: one shared channel per board, request-scoped on the server
  // (SSR renders the first value and closes), reconnecting on the client.
  const boardLive = liveQuery(boardStream, 'board');
  // The wire status, ARM-AWARE (card #289's follow-up): the Offline chip
  // must read the wire that actually carries the board. With the flag on
  // the v2 source drives the board and the v1 producer never opens —
  // reading boardLive.status there pinned the chip on a dead wire
  // (Offline forever, even while data refreshed through the topic). So
  // the source factory records which arm it chose, and the v2 arm
  // reports the transport's connection words (the same vocabulary the
  // v1 status speaks — engine-stream maps them onto the chip either
  // way). Flag off: the accessor is today's, byte-identical (A7).
  const [v2DrivesBoard, setV2DrivesBoard] = createSignal(false);
  // Starts 'connecting' — engine-stream maps the unknown word onto its
  // connecting state until the transport's first SUBSCRIBED lands.
  const [v2Wire, setV2Wire] = createSignal<'connected' | 'reconnecting' | 'closed' | 'connecting'>(
    'connecting',
  );
  const boardWireStatus = (): string =>
    v2DrivesBoard() ? v2Wire() : boardLive.status(props.params.boardId);
  // The L2 entity store (phase 1): both engines normalize their durable
  // snapshots into it — every chip on this page resolves tag names from
  // it, so a rename re-renders them all in the frame it lands (the
  // canonical test). Declared BEFORE the engines: their ingest closures
  // reference it, and while those only fire on async durable emissions
  // today, the reference must not depend on that.
  const entities = useEntities();
  // Cold paint (ADR-2, #135): fill the store from the per-entity cache
  // while the snapshot is in flight — fire-and-forget (never blocks the
  // open), fill-only (a row the store holds is never regressed), and the
  // snapshot's own merge replaces the cached rows in the pass it owns.
  // Param-keyed: navigating to another board reuses this component.
  createEffect(
    () => props.params.boardId,
    (boardId) => {
      void entities.hydrateBoardFromCache(boardId);
      // The v2 hub's cached pages are per-board (card #290): a param
      // change retires every OTHER board's pages — the route component
      // is reused, the previous board's chat/comments/events must not
      // leak into the next board's first paint.
      retireRtV2BoardTopics(boardId);
    },
  );
  // The v2 hub's author faces resolve from the roster FIRST (one fold,
  // one store — A5): the workspace sync keeps memberById current, and
  // the hub's targeted profiles read answers only what the roster
  // misses (one RLS-scoped read per unknown author, ADR-0030).
  setRtV2AuthorFaceResolver((userId) => {
    const member = entities.memberById(userId);
    return member
      ? { display_name: member.display_name, avatar_url: member.avatar_url }
      : undefined;
  });
  onCleanup(() => retireRtV2BoardTopics());
  // The rt v2 seam (card #289, behind the rt_v2_board registry flag —
  // the flags runtime, not the spike's ?rt=1 gate): with the flag off
  // this is exactly today's source — the cached server-producer stream,
  // untouched (A7: byte-identical, the flag read is the only extra code
  // the off path executes). With the flag on — browser only, the spike
  // gate's rule — the engine consumes the v2 transport source through
  // the SAME cachedStream wrapper: the initial snapshot still rides
  // getBoardSnapshot, the board topic takes over after, and the cache
  // writes / warm paint / board-open mark are unchanged on both states.
  // A flag snapshot still pending at open takes the registry's fallback
  // (false — safe by definition, never a guess; ADR-17). The
  // boardStream producer itself keeps running either way (the drawer's
  // composite slices consume it) — this card retires only the BOARD
  // slice's re-yielded snapshots, not the producer (card #296).
  //
  // The read is also failure-proof, and that is not defensive padding:
  // the flags query is an offline-wrapped read (#254) whose transport
  // failure PROPAGATES when nothing was ever saved — the honest face
  // for a read the visitor depends on. The board surface depends on no
  // flag, so a failed, pending or offline evaluation must read as the
  // registry's fallback too. The engine AWAITS its source factory
  // (engine-stream.ts's pull: `await streamSource(...)`), so the flag
  // is awaited here, inside the factory: it settles before the arm is
  // decided (no source re-creation when a pending snapshot lands — one
  // source per generation, Solid 2.0), a rejection is the fallback,
  // and a throw can never take the stream memo down. The offline-
  // predownload journey caught the tracked-read version painting an
  // empty board exactly that way.
  const engine = createBoardEngine(
    // Perf mark: board open → first snapshot (docs/architecture/performance.md budget).
    // The cached stream owns the mark: the cached seed paints instantly on
    // a warm open (stamped warm), the first live value ends a cold one;
    // every live yield refreshes the cache.
    async (boardId) => {
      const snapshot = await Promise.resolve(getFlagSnapshot()).catch(() => undefined);
      const v2 = !isServer && flagValue(snapshot, 'rt_v2_board');
      // The arm decision is the chip's source decision: record it so the
      // wireStatus accessor below reads the right wire (see the signals
      // above). The v1/spike arms reset it — a board-to-board navigation
      // between flag states must not leave the v2 wire words behind.
      setV2DrivesBoard(v2);
      return boardSurfaceSource(
        boardId,
        (id) => boardLive(id),
        { v2, spike: rtSpikeEnabled() },
        // The v2 source's snapshot fetch is injected here rather than
        // imported there: the L5 import gate (#136) — this controller
        // file is on the ratchet's allow-list, the source module is not.
        {
          fetchSnapshot: getBoardSnapshot,
          // The transport's connection words feed the chip when the v2
          // arm drives the board (the signals above).
          ...(v2 ? { onWireStatus: setV2Wire } : {}),
          // The composite half's wiring (card #290): the transport's
          // board_message / card_comment / event rows and the revision
          // gaps land in the board topic's hub — lazily imported (the
          // arm module holds the flag-off byte-identity; see its header).
          onRows: rtV2RowDispatch(boardId),
          onGap: rtV2GapArm(boardId),
        },
      );
    },
    () => props.params.boardId,
    EMPTY,
    () => boardWireStatus(),
    // The durable poll refresh gets its own mark: realtime outages show
    // up here, not in board-open. It also keeps the cache warm when
    // realtime is dead.
    //
    // Revision-gated (migration 0032's whole point): the poll's first
    // read is the cursor ALONE — one tiny query. An unchanged board
    // re-feeds the cached snapshot instead of six reads plus the full
    // board over the wire, so idle tabs cost ~nothing server-side. The
    // cache rides the same stream the engine feeds from (cachedStream
    // writes every yield), so its revision is the engine's own; a
    // missing/evicted cache or any landed write — mine or another
    // viewer's, realtime dead or alive — bumps the cursor and takes the
    // full path. Server logs showed the ungated poll re-snapshotting
    // every 20s per tab at 600ms–1.5s a pull.
    () =>
      perfTrack('board-refresh', async () => {
        const id = props.params.boardId;
        const [revision, cached] = await Promise.all([
          getBoardRevision(id),
          cacheGet<BoardSnapshot>(`board:${id}`),
        ]);
        if (cached && cached.revision === revision) return cached;
        const snapshot = await getBoardSnapshot(id);
        cachePut(`board:${id}`, snapshot);
        return snapshot;
      }),
    // Phase 1 (ADR-1): every durable board snapshot lands its tag
    // rows and card_tags join rows in the entity store — the chips
    // below resolve names from it, not from their embedded copies.
    // Phase 2 (#134): cards and lists normalize in the same pass, and
    // the engine's guard set rides along — a guarded row keeps the
    // value the op already wrote (#243).
    (snap, keep) => entities.ingestBoardSnapshot(snap, keep),
  );
  const view = engine.view;
  const me = createMemo(() => getMe());
  // #251 — close the missed-echo window on every (re)join: a write that
  // landed between this connection's snapshot read and its realtime
  // handshake (the kept record ACK'd by another page during the sign-in
  // ceremony, or racing the return load) is invisible to the connection
  // forever — pre-fix the board waits for the 20s poll, and a replayed
  // op whose record was consumed elsewhere strands its sync chip (the
  // sweep only watches dispatched ops). One grace-delayed refresh per
  // join: revision-gated when nothing changed, and its fold retires an
  // op whose echo was lost in the same pass.
  refreshOnJoin(
    () => boardWireStatus(),
    () => props.params.boardId,
    () => engine.refresh(),
  );
  // #150 — the reconnect catch-up: the drainer's wakes (the connectivity
  // flip, the visibility flip) ask the O(1) revision question FIRST, so a
  // tab that slept through writes lands its catch-up in one cursor query
  // (fresh) or one snapshot fetch (stale) — before the 20s drift poll's
  // window elapses. The poll stays as the backstop; join-refresh keeps
  // its grace. Scoped to THIS board: the ask and the fetch never name
  // another board (the #126 zero-snapshot guarantee, pinned in
  // reconnect-catchup.test.tsx).
  catchUpOnWake({
    key: () => props.params.boardId,
    revision: () => view().revision,
    serverRevision: (id) => getBoardRevision(id),
    refresh: () => engine.refresh(),
  });
  const navigate = useNavigate();
  // #251 — a session the server refused (the live source ended on it)
  // leaves for sign-in with this board as the return path; the persisted
  // queue keeps any refused writes and the drain re-sends them once the
  // ceremony returns. A DOCUMENT load, not a client navigation: the
  // refused session leaves the router's query cache still answering
  // getMe with the signed-in user, and a client navigation to /sign-in
  // would bounce straight back here off its signed-in check — board and
  // sign-in would ping-pong while the cache is stale.
  createEffect(
    () => engine.sessionExpired(),
    (expired) => {
      if (!expired) return;
      // #114 — an explicit session end heard from a sibling lands this
      // tab on the signed-out home (App's flip effect carries it
      // there); the sign-in bounce with a return path is for the
      // quieter ends — expiry, a revoke noticed on a read — where
      // coming back to THIS board is the point.
      window.location.assign(
        homeLandingPending() ? '/' : signInHref(location.pathname + location.search),
      );
    },
  );
  // The persisted outbox (#144, #256): every queueable board op —
  // cards, lists, the board's own settings, comments — queues durably,
  // rehydrates on boot, and drains one-drainer-per-browser under a Web
  // Lock. Access, role, invite, member, team and connection ops never
  // enter it (ADR-0022): their surfaces live outside this controller.
  const outbox = createBoardOutbox({
    engine,
    view,
    boardId: () => props.params.boardId,
    userId: () => me()?.id,
    sends: {
      createCard: (listId, title, clientOp) => createCard(listId, title, clientOp),
      moveCard: (cardId, listId, position, expected) =>
        moveCardServer(
          cardId,
          listId,
          position,
          expected?.list_id ? { list_id: expected.list_id } : undefined,
        ),
      updateCard: (cardId, patch, clientOp, expected) => {
        // #257 (ADR-0025): only the fields the server compares ride the
        // guard — tags/assignees have no expected-value check yet.
        const guard =
          expected && ('title' in expected || 'description' in expected || 'priority' in expected)
            ? {
                ...(expected.title !== undefined ? { title: expected.title as string } : {}),
                ...(expected.description !== undefined
                  ? { description: expected.description as string }
                  : {}),
                ...(expected.priority !== undefined
                  ? { priority: expected.priority as string | null }
                  : {}),
              }
            : undefined;
        return updateCardServer(cardId, patch, clientOp, guard);
      },
      resolveCard: (cardId) => resolveCardServer(cardId),
      unresolveCard: (cardId) => unresolveCardServer(cardId),
      createList: (boardId, name, clientOp) => createList(boardId, name, clientOp),
      updateList: (listId, patch) => updateListServer(listId, patch),
      deleteList: (listId) => deleteList(listId),
      updateBoard: (boardId, patch) => updateBoardServer(boardId, patch),
      addComment: (cardId, body, clientOp, cardClientOp) =>
        addComment(cardId, body, clientOp, cardClientOp),
    },
    // A true write failure drops the prediction on peers (a transport
    // park keeps it — the edit is still queued, #144).
    failRelay: (opId) => presence.broadcastOpFail(opId),
    // #134 — the store decodes every card op the same instant the view
    // applies it: the face resolves by id, so the optimistic value must
    // live in the store too, and a guarded snapshot cannot revert it.
    onOpApply: (payload, now) => entities.writeBoardOp(payload, now),
  });
  // The failures tray (#121): this page's unresolved failed writes stay
  // listed app-wide until retried or dismissed. Tracking dies with the
  // route (unresolved entries go stale — the change was reverted).
  const failures = useOpFailures();
  // #251 — every op this engine authors rides the persisted outbox
  // (ADR-0022's queueable set), so a session refusal truthfully
  // promises the re-send after sign-in.
  failures.track(engine, 'this board', { kept: true });

  // The per-board last-synced watermark (offline UX): every durable
  // snapshot the engine merges stamps the board's freshness. Reads the
  // view's revision — the merged cursor, not the raw wire's.
  createEffect(
    () => ({ boardId: props.params.boardId, revision: view().revision }),
    ({ boardId, revision }) => markBoardSynced(boardId, revision),
  );

  // The install affordance's engagement signal: edits are the moment a
  // user benefits from installing. Counted per session, never blocking.
  createEffect(
    () => engine.ops().filter((op) => !op.remote).length,
    (count, prev) => {
      if (count > (prev ?? 0)) noteEngagementEdit();
    },
  );

  // Prefetch bookkeeping (docs/architecture/performance.md, layer 3): this board is
  // the user's most-recently-opened (the dashboard warms from that
  // list), and while it is open its live channel owns the cache — a
  // late warm finishing over it must not write stale.
  //
  // Param-keyed, NOT onSettled: the route is param-reactive — navigating
  // to another board reuses this component — so the bookkeeping must
  // follow the param. The cleanup releases the previous board on each
  // change and at unmount.
  createEffect(
    () => props.params.boardId,
    (boardId) => {
      trackRecentBoard(boardId);
      warmBoardActive(boardId, true);
      return () => warmBoardActive(boardId, false);
    },
  );

  /** Live feed from the board relay into the open drawer's comment engine:
   *  received comment-created ops also append the row there. */
  const commentListeners = new Set<(event: CommentBusEvent) => void>();
  const commentBus: CommentBus = {
    emit: (payload, opId) => {
      for (const listener of commentListeners) listener({ type: 'op', payload, opId });
    },
    emitFail: (opId) => {
      for (const listener of commentListeners) listener({ type: 'fail', opId });
    },
    on: (listener) => {
      commentListeners.add(listener);
      return () => commentListeners.delete(listener);
    },
  };

  // ── provisional ops: the Figma relay ────────────────────────────────
  // The author applies + sends + RELAYS the op; receivers apply it as a
  // prediction the same instant. The durable echo retires it everywhere,
  // guards hold intermediate snapshots off, and the author's failure
  // relay (or the TTL) drops a prediction that never landed.

  /** Author path: outbox op + relay to the other viewers. The optional
   *  telemetry closure is the behavior event for the op — the engine
   *  fires it when the echo retires (the write is durable). The describe
   *  closure runs at ENQUEUE, before the local apply — the view still
   *  holds the old values, so a failed rename names both halves (#121).
   *  Queueable ops ride the persisted outbox (#144): the op id is fixed
   *  BEFORE dispatch so the record and the engine op share it, and it
   *  is the relay id too — one identity for the write everywhere.
   *  #256 — `expected` captures what the user saw when they acted (a
   *  move's previous list, an update's previous field values) at
   *  enqueue; the queue carries it to every send, for #257's
   *  server-side conflict check. */
  const runOp = (
    payload: BoardOpPayload,
    send: () => Promise<unknown>,
    telemetry?: () => void,
    expected?: unknown,
  ) => {
    // Offline is read-only. The editing surface is gone by then; this
    // catches an editor that was already open when the connection dropped.
    if (refusedOffline()) return;
    const opId = crypto.randomUUID();
    const spec = outbox.spec(payload, send, opId, expected);
    if (telemetry) spec.telemetry = telemetry;
    engine.mutate(spec, opId);
    presence.broadcastOp({ opId, payload });
  };

  const presence = createBoardPresence(
    props.params.boardId,
    () => me(),
    (op) => {
      // Receiver path: apply the relay as a provisional prediction. Unknown
      // payload shapes (older/newer clients) are ignored — the echo covers.
      if ('payload' in op && op.payload && typeof op.payload === 'object') {
        const payload = op.payload as BoardOpPayload;
        if (typeof payload.kind === 'string' && OPS_KNOWN.has(payload.kind)) {
          // #134 — a relayed op's decode lands in the store first (the
          // same order the workspace relay writes tag rows): the face
          // resolving by id repaints in this frame, with the view's
          // prediction as the provisional half until the echo.
          entities.writeBoardOp(payload, new Date().toISOString());
          engine.applyRemote(
            {
              kind: payload.kind,
              guards: guardsFor(payload),
              tempIds: tempIdsFor(payload),
              apply: (draft) => applyBoardOp(draft, payload, new Date().toISOString()),
              echo: (durable) => echoBoardOp(durable, payload),
            },
            op.opId,
          );
          // A comment lands in the open drawer's own engine as well.
          if (payload.kind === 'comment-created') {
            commentBus.emit(payload, op.opId);
          }
        }
      } else if ('opId' in op) {
        engine.failRemote(op.opId);
        // The open drawer's copy of that op drops too (same op id).
        commentBus.emitFail(op.opId);
      }
    },
  );

  return {
    boardLive,
    entities,
    engine,
    view,
    me,
    navigate,
    failures,
    commentBus,
    runOp,
    presence,
  };
}

export type BoardSync = ReturnType<typeof createBoardSync>;
