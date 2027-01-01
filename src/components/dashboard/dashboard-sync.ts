// Extracted from the dashboard route (card #137): the boards engine and
// its live plumbing — the shared live channel, the snapshot cache seed,
// the join refresh, the session-expiry leave, the workspace roster, the
// relay mirrors, the durable queue (author ops + replay specs) and the
// failures tray. A helper module (not a component) so the route stays a
// wiring file (L5 rule 6); it is called synchronously from the route's
// setup, so every signal/effect/memo keeps the owner and creation order
// it always had.
import { revalidate, useLocation, useNavigate } from '@solidjs/router';
import { isServer } from '@solidjs/web';
import { createEffect, createMemo, createSignal, getOwner, onCleanup, onSettled } from 'solid-js';

import { getMe } from '../../lib/auth';
import {
  boardsSeed,
  createBoard,
  deleteBoard,
  getBoardsSnapshot,
  provisionalBoard,
  EMPTY_BOARDS,
  type BoardsSnapshot,
} from '../../lib/boards';
import { membershipChangedJourney } from '../../lib/workspaces/membership-journey';
import { createEngine, type OpSpec } from '../../lib/sync';
import { refreshOnJoin } from '../../lib/join-refresh';
import { useConnectivity } from '../../lib/use-offline';
import { warmRecentBoards } from '../../lib/prefetch';
import { cachedStream, cacheGet, cachePut } from '../../lib/cache';
import { signInHref } from '../../lib/next-path';
import type { WorkspaceDetail } from '../../lib/workspaces';
import { getMyWorkspaces, getWorkspaceSnapshot } from '../../lib/workspaces';
import { createWorkspaceRelay } from '../../lib/workspace-relay';
import {
  applyBoardsOp,
  describeWorkspaceOp,
  echoBoardsOp,
  guardsForBoardsOp,
  revokeRemovesMyAccess,
  tempIdsForBoardsOp,
  type BoardCreatedOp,
  type BoardDeletedOp,
  type BoardRetiredOp,
  type WorkspaceOpPayload,
} from '../../lib/workspace-ops';
import {
  createQueueSurface,
  parksQueued,
  registerBoardsSurface,
  releaseBoardsSurface,
  WORKSPACE_QUEUE_KINDS,
} from '../../lib/outbox-authors';
import type { OutboxRecord } from '../../lib/outbox-store';
import { useEntities } from '../../lib/entity-store';
import { captureBoardCreated } from '../../lib/telemetry';
import { useOpFailures } from '../../lib/op-failures';
import { refusedOffline } from '../OfflineToast';

type BoardOpBoards = BoardCreatedOp | BoardDeletedOp | BoardRetiredOp;

/** A workspace roster row — board cards resolve avatars from it. */
export type DashboardMember = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
};

/**
 * The dashboard on the sync engine: board create/delete apply instantly
 * (shimmer placeholder, instant removal), the list is a live view of the
 * workspace's boards (teammates' changes appear on their own), and failures
 * surface as retryable toasts. Switching workspaces is instant — the list
 * just re-filters, no resubscribe.
 */
export function createDashboardSync() {
  const navigate = useNavigate();
  const me = createMemo(() => getMe());
  const workspaces = createMemo(() => getMyWorkspaces());
  // The store the dashboard's board rows normalize into (#134, fourth
  // slice): the list the route shows resolves through the store's
  // selectors, not the threaded view slice.
  const entities = useEntities();
  // The failures tray (#121): unresolved board create/delete failures
  // stay listed app-wide until retried or dismissed.
  const failures = useOpFailures();

  // The dashboard journey (docs/architecture/performance.md, layer 3): warm the boards
  // the user actually re-opens, idle-time — a click through to a recent
  // board then paints from cache instantly.
  onSettled(() => {
    warmRecentBoards();
  });

  // One shared channel for the board list, request-scoped under SSR.
  const boardsLive = boardsSeed;
  // The seed has no wire of its own (the server render, and the
  // unreachable-chunk fallback): its word is the device's own verdict, so
  // an offline fallback keeps the saved list under the Offline chip and a
  // return to the network re-pulls (engine-stream's reconnect gate).
  const connectivity = useConnectivity();
  const seedStatus = (): string => (connectivity() === 'offline' ? 'closed' : boardsLive.status());

  // ── the rt v2 dashboard source (card #292, the only browser path since
  // #296) ───────────────────────────────────────────────────────────────
  // The viewer's workspace topics plus the personal topic user:<uid> fold
  // into the snapshot the engine already consumes; boardsStream serves
  // only the server render's seed (the transport is browser-only) and the
  // unreachable-chunk fallback below. The whole v2 graph — the transport,
  // the topic-set effect, the disposal — lives behind the dynamic import
  // (createDashboardWire): the transport's weight never rides the route
  // chunk (the seam RT08/RT11 set). cachedStream seeds the cache before
  // the factory resolves, so the open mark is unchanged.
  const [wire, setWire] = createSignal<
    import('../../lib/boards/rt-dashboard').DashboardWire | null
  >(null);
  // The v1 wire, for the path where the lazy module itself is unreachable
  // (a failed chunk fetch while offline): the route serves its v1 channel
  // and mounts the watch — an unreachable chunk must not change the
  // offline face.
  const v1Wire = (): import('../../lib/boards/rt-dashboard').DashboardWire => ({
    sourceStream: async () => boardsLive(),
    status: () => null,
    adopt: () => {},
    watch: () => true,
    dispose: () => {},
  });
  const wireP: Promise<import('../../lib/boards/rt-dashboard').DashboardWire> = (async () => {
    try {
      // The owner is captured synchronously: after the import's async
      // gap the component's owner context is gone, and the wire's
      // topic-set effect would register unowned (never disposed).
      const owner = getOwner();
      const m = await import('../../lib/boards/rt-dashboard');
      const w = m.createDashboardWire({
        owner,
        me,
        workspaces,
        resnapshot: () => getBoardsSnapshot(),
        fallback: boardsLive,
        onMembershipChanged: () => {
          // MY membership row changed (joined, role change, removed) or a
          // joined workspace's row did — the exact journey the v1 watch
          // ran, now on the personal topic's notice (no reload anywhere).
          void membershipChangedJourney(navigate);
          void engine.refresh();
        },
      });
      setWire(w);
      return w;
    } catch {
      const w = v1Wire();
      setWire(w);
      return w;
    }
  })();
  onCleanup(() => void wireP.then((w) => w.dispose()));

  // Warm opens paint from the cache first (the same contract the board
  // route gives board snapshots): the seed yields instantly, the live
  // channel revalidates behind it, and every durable emission writes
  // back — the copy always has an update path.
  const engine = createEngine<BoardsSnapshot>({
    // The dashboard's open mark (card #125): the boards list is the
    // first open path the app has — cachedStream stamps it warm when
    // the seed paints and cold when the wire does, the same contract
    // as every other open.
    streamSource: () =>
      cachedStream(
        'boards',
        // The lazy decision: the v2 fork in the browser, the v1 channel
        // under SSR or an unreachable chunk (the wire hands the fallback
        // itself). Either way the cache seed has already painted
        // (cachedStream seeds first).
        () => wireP.then((w) => w.sourceStream()),
        'boards-revalidate',
        'dashboard-open',
      ),
    key: () => 'boards',
    empty: EMPTY_BOARDS,
    clone: (snapshot) => ({ boards: snapshot.boards.slice(), access: snapshot.access }),
    merge: (draft, snapshot, keep) => {
      // Server rows first, guarded locals preserved; newest activity on top.
      // Rows entering the view are copies (snapshot isolation — see
      // mergeRows) and unchanged rows keep their identity (no churn).
      const kept = draft.boards.filter((row) => keep.has(row.id));
      const keptIds = new Set(kept.map((row) => row.id));
      const prev = new Map(draft.boards.map((row) => [row.id, row]));
      const merged = [
        ...snapshot.boards
          .filter((row) => !keptIds.has(row.id))
          .map((row) => {
            const old = prev.get(row.id);
            return old && JSON.stringify(old) === JSON.stringify(row) ? old : { ...row };
          }),
        ...kept,
      ].sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at));
      if (
        draft.boards.length !== merged.length ||
        draft.boards.some((row, i) => row !== merged[i])
      ) {
        draft.boards = merged;
      }
      draft.access = snapshot.access;
    },
    status: () => wire()?.status() ?? seedStatus(),
    refresh: async () => {
      const snapshot = await getBoardsSnapshot();
      // The durable poll's re-land adopts into the v2 fork too, so a
      // poll landing between topic events never regresses the fork (the
      // members route's adopt pattern).
      wire()?.adopt(snapshot);
      return snapshot;
    },
    // #134 (fourth slice) — every durable boards emission normalizes
    // into the entity store; the engine's guard set rides along (#243).
    ingest: (snapshot, keep) => entities.ingestBoardsSnapshot(snapshot, keep),
  });
  // #251 — the dashboard has the same missed-echo window the board route
  // closes (see join-refresh.ts): one cheap refresh on every (re)join.
  refreshOnJoin(
    () => (wire() && wire()?.status() === null ? seedStatus() : 'connecting'),
    () => 'boards',
    () => engine.refresh(),
  );
  // #251 — the dashboard's writes (board create/delete) ride the
  // durable queue (#256), so a session refusal truthfully promises
  // the re-send after sign-in.
  failures.track(engine, 'the dashboard', { kept: true });

  // #251 — the session dying under the dashboard ends its live source the
  // same way it ends a board's, and the death stops inside the engine: no
  // boundary sees it, the workspace read answers [] for a gone session,
  // and the screen keeps rendering a signed-in shell over a dead read —
  // the "create workspace" emptiness. Leave for sign-in instead (the
  // document load kills the stale getMe cache; the ceremony lands back
  // here). A plain network failure never trips this: the source keeps
  // reconnecting, offline keeps serving the saved list.
  const location = useLocation();
  createEffect(
    () => engine.sessionExpired(),
    (expired) => {
      if (expired) window.location.assign(signInHref(location.pathname + location.search));
    },
  );

  const currentWorkspaceId = () => workspaces().find((w) => w.current)?.id;
  /** A workspace's boards, store-first (#134, fourth slice): the
   *  store's rows are the one reference — a rename or retire lands in
   *  the frame its op/relay writes. The view's provisional (temp-id)
   *  rows — in-flight creates whose echo has not ingested yet — ride
   *  along (the CardFace fallback rule). Newest activity on top, the
   *  dashboard merge's own order, both halves. */
  const boardsOf = (wsId: string) => {
    const durable = entities.boardsOfWorkspace(wsId);
    const durableIds = new Set(durable.map((row) => row.id));
    const provisional = engine
      .view()
      .boards.filter((row) => row.workspace_id === wsId && !durableIds.has(row.id));
    if (provisional.length === 0) return durable;
    return [...durable, ...provisional].sort(
      (a, b) => +new Date(b.updated_at) - +new Date(a.updated_at),
    );
  };
  /** The current workspace's. */
  const allBoards = () => boardsOf(currentWorkspaceId() ?? '');
  /** The current workspace's members — board cards resolve avatars. */
  const [wsMembers, setWsMembers] = createSignal<DashboardMember[]>([]);
  createEffect(
    () => currentWorkspaceId(),
    (id) => {
      if (!id) {
        setWsMembers([]);
        return;
      }
      // Roster cache first (any board/members/team/search visit warms the
      // same key): the member avatars paint instantly on reload; the
      // fetch behind revalidates and writes back. Sequential on purpose:
      // a slow cache read resolving AFTER the fetch would paint stale
      // members over fresh (the timeline race from the #8 round).
      void (async () => {
        const cached = await cacheGet<WorkspaceDetail>(`ws-detail:${id}`);
        if (cached) setWsMembers(cached.members);
        const detail = await getWorkspaceSnapshot(id).catch(() => null);
        setWsMembers(detail?.members ?? []);
        if (detail) cachePut(`ws-detail:${id}`, detail);
      })();
    },
  );

  // ── the workspace relay: board create/delete reaches peers instantly ──
  const relay = createWorkspaceRelay(
    currentWorkspaceId,
    () => me(),
    (op) => {
      if ('payload' in op && op.payload && typeof op.payload === 'object') {
        const raw = op.payload as WorkspaceOpPayload;
        // A policy change (who can create boards / invite allowlist) flips
        // the create button's visibility — the workspaces query is the
        // source of that, so revalidate it live.
        if (raw.kind === 'ws-policy-changed') {
          revalidate('workspaces');
          return;
        }
        // board-created is deliberately NOT applied from the relay: the
        // receiver may have no access to the new board, and a provisional
        // ghost they can never see in the database would shimmer on their
        // list until the TTL. The durable stream (RLS-filtered) delivers it
        // to exactly the people who can see it, in a few hundred ms.
        // board-retired (#268) drops the row exactly like board-deleted —
        // the receiver's list already holds it, so no data is invented.
        if (raw.kind !== 'board-deleted' && raw.kind !== 'board-retired') {
          // #123 — a personal access revocation aimed at ME takes the
          // board off my list in this frame (the same removal a retire
          // runs). The verdict is the registry's: role-based access never
          // ends, so owners/admins keep the row (an override's removal
          // lets the role speak) and the durable boards stream — whose
          // binding hears MY grant rows — re-adds a board a wrong hint
          // dropped. A team-grant revoke needs my full team roster, which
          // the dashboard doesn't hold (only its admin teams) — those
          // wait for the durable stream (the same latency every roster
          // change here has).
          if (
            raw.kind === 'access-changed' &&
            revokeRemovesMyAccess(raw, {
              meId: me()?.id ?? null,
              boardOwnerId:
                entities.memberByPersonId(
                  entities.boardById(raw.boardId)?.created_by ??
                    engine.view().boards.find((board) => board.id === raw.boardId)?.created_by ??
                    '',
                )?.user_id ?? null,
              myRole: workspaces().find((workspace) => workspace.current)?.role ?? null,
              myTeamIds: new Set<string>(),
              teamGrants: [],
            })
          ) {
            const payload: BoardDeletedOp = { kind: 'board-deleted', boardId: raw.boardId };
            entities.writeWorkspaceOp(payload, new Date().toISOString());
            engine.applyRemote(
              {
                kind: payload.kind,
                guards: guardsForBoardsOp(payload),
                tempIds: tempIdsForBoardsOp(payload),
                apply: (draft) => applyBoardsOp(draft, payload),
                echo: (durable) => echoBoardsOp(durable, payload),
              },
              op.opId,
            );
          }
          return;
        }
        const payload: BoardOpBoards = raw;
        // #134 (fourth slice) — the relayed op's decode lands in the
        // store first (the same order the board route's relay writes
        // card rows): a store-reading surface repaints in this frame.
        entities.writeWorkspaceOp(payload, new Date().toISOString());
        engine.applyRemote(
          {
            kind: payload.kind,
            guards: guardsForBoardsOp(payload),
            tempIds: tempIdsForBoardsOp(payload),
            apply: (draft) => applyBoardsOp(draft, payload),
            echo: (durable) => echoBoardsOp(durable, payload),
          },
          op.opId,
        );
      } else if ('opId' in op) {
        engine.failRemote(op.opId);
      }
    },
  );

  // ── the durable queue for the dashboard's own writes (#256) ──────────
  // A board create/delete survives the tab dying and the dashboard
  // closing: the record enqueues before the dispatch, replays as a
  // pending row on reopen, and drains under the shared per-user Web
  // Lock — here while the dashboard lives, the app-wide drainer
  // otherwise. The boards-surface registration tells that drainer
  // these records have a live owner while this page is open.
  const queue = createQueueSurface({
    engine,
    userId: () => me()?.id,
    owns: (record) => WORKSPACE_QUEUE_KINDS.has(record.kind),
  });
  registerBoardsSurface();
  /** Rebuild a replayed board create/delete's engine spec from its
   *  stored record (the registry contract: closures are never
   *  persisted). Records from another workspace are never adopted
   *  here — their write belongs to their dashboard. */
  const boardsSpecFromRecord = (record: OutboxRecord): OpSpec<BoardsSnapshot> | null => {
    const payload = record.payload as WorkspaceOpPayload & { teamTarget?: string | null };
    if (record.kind === 'board-created') {
      const created = payload as BoardCreatedOp;
      if (created.board.workspace_id !== currentWorkspaceId()) return null;
      return {
        kind: created.kind,
        guards: guardsForBoardsOp(created),
        tempIds: tempIdsForBoardsOp(created),
        describe: () =>
          describeWorkspaceOp(created, {
            boardName: (id) => engine.view().boards.find((b) => b.id === id)?.name ?? null,
          }),
        apply: (draft) => applyBoardsOp(draft, created),
        send: () =>
          createBoard(
            created.board.name,
            created.board.client_op ?? null,
            created.board.description ?? '',
            payload.teamTarget ?? null,
          ),
        echo: (durable) => echoBoardsOp(durable, created),
      };
    }
    if (record.kind === 'board-deleted') {
      const removed = payload as BoardDeletedOp;
      if (!engine.view().boards.some((board) => board.id === removed.boardId)) return null;
      return {
        kind: removed.kind,
        guards: guardsForBoardsOp(removed),
        describe: () =>
          describeWorkspaceOp(removed, {
            boardName: (id) => engine.view().boards.find((b) => b.id === id)?.name ?? null,
          }),
        apply: (draft) => {
          applyBoardsOp(draft, removed);
          // #134 (fourth slice) — the replayed op's decode mirrors to the
          // store (the replaySpec pattern): the view removal must not
          // leave a ghost row the dashboard would resurrect.
          entities.writeWorkspaceOp(removed, new Date().toISOString());
        },
        send: () => deleteBoard(removed.boardId),
        echo: (durable) => echoBoardsOp(durable, removed),
      };
    }
    return null;
  };
  // The queue replays once the session resolves: `me()` is an async
  // memo that throws outside a tracking scope until it lands, so the
  // rehydrate fires from this effect (the board-outbox boot-effect
  // pattern), never from the component body. The effect is created on
  // the server too (hydration child ids); only its read is guarded.
  createEffect(
    () => {
      if (isServer) return null;
      return me()?.id ?? null;
    },
    (who) => {
      if (who) void queue.rehydrate(boardsSpecFromRecord);
    },
  );
  onCleanup(() => {
    queue.dispose();
    releaseBoardsSurface();
  });

  const addBoard = (name: string, description: string, teamTarget?: string | null) => {
    const payload: BoardCreatedOp = {
      kind: 'board-created',
      // The provisional row (#256): every column the fold needs, minted
      // here — the record and the replay reuse its ids.
      board: provisionalBoard(
        name,
        description,
        entities.personIdOf(currentWorkspaceId() ?? '', me()?.id ?? '') ?? '',
        currentWorkspaceId() ?? '',
      ),
    };
    const opId = crypto.randomUUID();
    // #256 — the durable record: the team target rides the payload (it
    // is not part of the relay shape), and the plain sentence is
    // captured at enqueue.
    const record: OutboxRecord = {
      id: opId,
      userId: me()?.id ?? '',
      boardId: payload.board.id,
      kind: payload.kind,
      payload: { ...payload, teamTarget: teamTarget ?? null },
      enqueuedAt: Date.now(),
      attempts: 0,
      summary: `Create board “${name}”`,
    };
    const tracked = queue.author(record, () =>
      createBoard(name, payload.board.client_op ?? null, description, teamTarget ?? null),
    );
    engine.mutate(
      {
        kind: payload.kind,
        guards: guardsForBoardsOp(payload),
        tempIds: tempIdsForBoardsOp(payload),
        // #121 — the summary names the board ("create board “Roadmap”").
        describe: () =>
          describeWorkspaceOp(payload, {
            boardName: (boardId) =>
              engine.view().boards.find((b) => b.id === boardId)?.name ?? null,
          }),
        apply: (draft) => {
          applyBoardsOp(draft, payload);
          // #134 (fourth slice) — the store decode mirrors the view's
          // optimistic removal (the same seam the board route's op specs
          // use, `replaySpec`'s applyToStore): the dashboard reads the
          // store, so a ghost row must not outlive the op.
          entities.writeWorkspaceOp(payload, new Date().toISOString());
        },
        // The queue-tracked send: an ACK deletes the record, a
        // transport failure parks, a refusal fails the op and keeps the
        // plain reason on the record.
        send: () =>
          tracked.send().catch((error) => {
            if (!parksQueued(error)) relay.broadcastOpFail(opId);
            throw error;
          }),
        parkOnTransport: tracked.parkOnTransport,
        echo: (durable) => echoBoardsOp(durable, payload),
        // The board_created behavior event: fires once at this author
        // op's echo retirement (the offline replay path builds its spec
        // without telemetry, matching card_created's contract). No
        // templates exist — is_from_template is false today, and the
        // slot ships so the schema stays stable.
        telemetry: () => captureBoardCreated({ boardId: payload.board.id, isFromTemplate: false }),
      },
      opId,
    );
    relay.broadcastOp({ opId, payload });
  };

  const retireBoard = (boardId: string) => {
    if (refusedOffline()) return;
    // #256 — `awaits` holds this retire behind a queued create of the
    // same (still-temporary) board: the drainer only sends it once the
    // create lands and its durable id replaces the temp one.
    const payload: WorkspaceOpPayload & { awaits: string[] } = {
      kind: 'board-deleted',
      boardId,
      awaits: [boardId],
    };
    const opId = crypto.randomUUID();
    const record: OutboxRecord = {
      id: opId,
      userId: me()?.id ?? '',
      boardId,
      kind: payload.kind,
      payload,
      enqueuedAt: Date.now(),
      attempts: 0,
      // The view still holds the board row — the sentence names it.
      summary: `Retire board “${
        engine.view().boards.find((b) => b.id === boardId)?.name ?? 'that board'
      }”`,
    };
    const tracked = queue.author(record, () => deleteBoard(boardId));
    engine.mutate(
      {
        kind: payload.kind,
        guards: guardsForBoardsOp(payload),
        // #121 — the view still holds the board row, so the summary can
        // name it before the optimistic removal.
        describe: () =>
          describeWorkspaceOp(payload, {
            boardName: (id) => engine.view().boards.find((b) => b.id === id)?.name ?? null,
          }),
        apply: (draft) => applyBoardsOp(draft, payload),
        send: () =>
          tracked.send().catch((error) => {
            if (!parksQueued(error)) relay.broadcastOpFail(opId);
            throw error;
          }),
        parkOnTransport: tracked.parkOnTransport,
        echo: (durable) => echoBoardsOp(durable, payload),
      },
      opId,
    );
    relay.broadcastOp({ opId, payload });
  };

  return {
    me,
    workspaces,
    currentWorkspaceId,
    allBoards,
    boardsOf,
    engine,
    boardsLive,
    watchGate: () => wire()?.watch() ?? false,
    wsMembers,
    addBoard,
    retireBoard,
  };
}

export type DashboardSync = ReturnType<typeof createDashboardSync>;
