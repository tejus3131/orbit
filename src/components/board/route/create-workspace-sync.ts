// Extracted from the board route (card #137): the workspace-detail engine
// — members, roles, and per-board access overrides — that powers the
// settings drawer, plus the active-workspace follow effect and the
// workspace relay. A helper module (not a component) so the route stays a
// wiring file (L5 rule 6); called synchronously from the route's setup,
// so every signal/effect/memo keeps its owner and creation order.
import { liveQuery, revalidate, type RouteProps } from '@solidjs/router';
import { createEffect, createSignal, onCleanup } from 'solid-js';

import { cachedStream } from '../../../lib/cache';
import { connectivity } from '../../../lib/offline-state';
import { flagValue, useFlags } from '../../../lib/flags/snapshot';
import type { WorkspaceRt } from '../../../lib/workspaces/rt-detail';
import { createWorkspaceRelay } from '../../../lib/workspace-relay';
import {
  applyDetailOp,
  echoDetailOp,
  guardsForDetailOp,
  mergeWorkspaceDetail,
  revokeRemovesMyAccess,
  tempIdsForDetailOp,
  WS_OPS_KNOWN,
  type WorkspaceOpPayload,
} from '../../../lib/workspace-ops';
import {
  createDetailPollRefresh,
  getMyWorkspaces,
  reserveSwitchIntent,
  switchWorkspaceOrdered,
  workspaceStream,
  type WorkspaceDetail,
} from '../../../lib/workspaces';
import { ACCESS_ENTITY, createEngine } from '../../../lib/sync';
import type { EntityStore } from '../../../lib/entity-store';
import type { BoardSync } from './create-board-sync';
import { EMPTY_DETAIL } from '../../../lib/workspaces/types';

/** The roster mirror (#136, the members page's pattern): a relayed
 *  roster op's row effect lands in the entity store the same instant it
 *  lands in the engine draft — the drawer's markdown contexts resolve
 *  members and teams from the store, so a teammate's roster change must
 *  reach it without waiting for the durable snapshot. Access ops are
 *  deliberately not mirrored: the store's override rows have no single-row
 *  revoke path, and the drawer's access reads still ride the detail
 *  (removing that split is the L2 table's next entry, not this card's). */
export function mirrorRosterToStore(
  entities: EntityStore,
  wsId: string,
  payload: WorkspaceOpPayload,
): void {
  switch (payload.kind) {
    case 'member-joined':
      entities.writeMembers(wsId, [
        {
          user_id: payload.userId,
          role: payload.role,
          display_name: payload.displayName,
          username: null,
          email: null,
          avatar_url: payload.avatarUrl,
          created_at: new Date().toISOString(),
        },
      ]);
      return;
    case 'member-role':
      entities.writeMembers(wsId, [{ user_id: payload.userId, role: payload.role }]);
      return;
    case 'member-renamed':
      // #134 — the mention chips and assignee faces resolve the row from
      // the store; the patch repaints them in the frame the op lands.
      entities.writeMembers(wsId, [{ user_id: payload.userId, display_name: payload.displayName }]);
      return;
    case 'member-removed':
      entities.removeMember(payload.userId);
      return;
    case 'team-created':
      entities.writeTeams(wsId, [
        { id: payload.teamId, name: payload.name, description: payload.description },
      ]);
      return;
    case 'team-deleted':
      entities.removeTeam(payload.teamId);
      return;
    case 'team-member':
      entities.writeTeamMember(payload.teamId, payload.userId, payload.role);
      return;
    default:
      return; // access/invite/policy/tag ops have no roster row here
  }
}

export function createWorkspaceSync(props: RouteProps<'/b/:boardId'>, sync: BoardSync) {
  const { view, me, engine, entities, failures, navigate } = sync;

  // #123 — the last access revocation aimed at this viewer. `n` counts so
  // a repeated revoke of the same board still re-fires the lock-context
  // prune in create-board-ui; null until one arrives.
  const [accessRevoked, setAccessRevoked] = createSignal<{
    boardId: string;
    n: number;
  } | null>(null);

  // ── workspace detail: members, roles, and per-board access overrides ──
  // Powers the settings drawer's grant UI. Durable snapshots arrive on the
  // workspace stream; provisional ops on the relay below. The key follows
  // the board's workspace (null until the board snapshot lands — the engine
  // simply re-keys when it appears).
  //
  // The rt v2 half (card #291): flag ON the workspace-topic events fold
  // through the v2 source into the same detail folds and workspaceStream
  // is never invoked — the board-topic lane is NOT touched here (its
  // owner wires it). Flag OFF the v1 stream below runs exactly as before
  // (A7). The v2 module is DYNAMICALLY imported — the seam RT08 set for
  // the board source (the /b/:boardId budget): the flag is default-off,
  // so the transport module's weight never rides the route chunk; the
  // first flag-on source pull pays the chunk fetch, once (module caches).
  const flags = useFlags();
  const rtV2 = () => flagValue(flags(), 'rt_v2_workspace');
  let rtP: Promise<WorkspaceRt> | null = null;
  const rtFor = () =>
    (rtP ??= import('../../../lib/workspaces/rt-detail').then((m) =>
      m.createWorkspaceRt({
        workspaceId: () => view().board.workspace_id ?? '',
        enabled: rtV2,
        meId: () => me()?.id ?? null,
      }),
    ));
  onCleanup(() => {
    if (rtP) void rtP.then((r) => r.dispose());
  });
  const workspaceLive = liveQuery(workspaceStream, 'ws-detail');
  const wsEngine = createEngine<WorkspaceDetail>({
    // Stale-while-revalidate like the board itself (docs/architecture/performance.md,
    // layer 1): the cached roster paints members — names, avatars — the
    // instant the page opens; the live producer revalidates behind it.
    // This is the fix for the reload flash on card #51: image BYTES were
    // instant in the service worker, but the roster carrying avatar_url
    // was a cold fetch, so every avatar showed the "?" fallback until it
    // landed. An empty key (pre-snapshot) ends quietly — nothing caches.
    streamSource: (key) =>
      cachedStream(
        `ws-detail:${key}`,
        () => (key && rtV2() ? rtFor().then((r) => r.streamSource(key)) : workspaceLive(key)),
        'ws-detail-revalidate',
        'ws-detail-open',
      ),
    key: () => view().board.workspace_id ?? '',
    empty: EMPTY_DETAIL,
    clone: (snapshot) => ({
      workspace: { ...snapshot.workspace },
      myRole: snapshot.myRole,
      members: snapshot.members.slice(),
      invites: snapshot.invites.slice(),
      boards: snapshot.boards.slice(),
      access: { ...snapshot.access },
      tags: snapshot.tags.slice(),
      teams: snapshot.teams.map((team) => ({ ...team, members: team.members.slice() })),
      deactivatedTeams: snapshot.deactivatedTeams.slice(),
      retiredBoards: snapshot.retiredBoards.slice(),
      teamAccess: Object.fromEntries(
        Object.entries(snapshot.teamAccess).map(([key, value]) => [key, value.slice()]),
      ),
    }),
    merge: mergeWorkspaceDetail,
    // The workspace's tag vocabulary joins the entity store too —
    // richer rows than the board's chips carry (descriptions land).
    // Guarded ids keep their local rows (#243 — a relayed rename a
    // snapshot's read predates must not revert the store).
    ingest: (detail, keep) => entities.ingestWorkspaceDetail(detail, keep),
    // rt.status's word, inline (the module is lazy): the connection
    // tracks the device's connectivity — the same expression rt-detail
    // answers with once its transport exists.
    status: () =>
      rtV2()
        ? connectivity() === 'offline'
          ? 'closed'
          : 'connected'
        : workspaceLive.status(view().board.workspace_id ?? ''),
    // The durable poll is revision-gated (card #308): each tick asks the
    // O(1) workspace_revisions cursor first and only a moved (or
    // unreadable) cursor takes the full snapshot path.
    refresh: createDetailPollRefresh({
      workspaceId: () => view().board.workspace_id ?? '',
      onFetched: (_id, snapshot) => {
        // Adopt into the fork only when the v2 source has run (rtP set):
        // without a fork the adopt is a no-op — flag off skips entirely.
        if (snapshot && rtP) void rtP.then((r) => r.adopt(snapshot));
      },
    }),
  });
  // The settings drawer's ops (access grants, invites) share the board
  // page's tray scope (#121). None of them is persisted (ADR-0022:
  // security-state ops never enter the outbox), so a session refusal
  // must say the change was not saved — never promise a re-send (#251).
  failures.track(wsEngine, 'this board', { kept: false });

  // Direct visits (link, bookmark, notification) can land on a board whose
  // workspace isn't the active one — the switcher, dashboard, and every
  // workspace-scoped page must agree with what's on screen, so the active
  // choice follows the board's workspace. Board-only guests (no membership
  // in the board's workspace) keep their current choice untouched.
  // The intent is RESERVED before the async membership lookup, so a lookup
  // that resolves late can never claim the newest token and overwrite a
  // newer selection; "already active" is decided by the coordinator itself
  // from the cookie inside its serialized slot (never from a stale cached
  // snapshot), so a corrective switch is always queued when it matters.
  createEffect(
    () => view().board.workspace_id,
    (boardWorkspaceId) => {
      if (!boardWorkspaceId) return;
      const intent = reserveSwitchIntent();
      void (async () => {
        try {
          const mine = await getMyWorkspaces();
          // Board-only guest: no membership in the board's workspace —
          // the reservation is simply abandoned (it never enters the
          // request chain), and the active choice stays untouched.
          if (!mine.some((ws) => ws.id === boardWorkspaceId)) return;
          const outcome = await switchWorkspaceOrdered(boardWorkspaceId, intent);
          // 'current' can still need a refresh: a superseded switch may
          // have written the cookie without any caller revalidating, so
          // the cached "current" flag can lag behind the cookie. Refresh
          // on every non-superseded outcome.
          if (outcome !== 'superseded') {
            revalidate('workspaces');
            revalidate('boards');
          }
        } catch {
          // Best effort: on failure the active choice stays as it was —
          // the board itself still renders, and the next visit retries.
        }
      })();
    },
  );

  // The workspace relay carries workspace life into this page twice over:
  //  * the SETTINGS DRAWER's engine (members, roles, access overrides)
  //  * the board engine's myAccess — an admin flips THIS viewer's access
  //    and the editing surface appears/disappears instantly (the guarded
  //    myAccess holds against older durable snapshots until the echo
  //    confirms).
  // The author of an access change broadcasts here; the drawer's author
  // path mirrors it (an author's own broadcast doesn't loop back).
  const wsRelay = createWorkspaceRelay(
    () => view().board.workspace_id,
    () => me(),
    (op) => {
      if ('payload' in op && op.payload && typeof op.payload === 'object') {
        const payload = op.payload as WorkspaceOpPayload;
        if (!WS_OPS_KNOWN.has(payload.kind)) return;
        // The relay is per workspace (the accessor above), so every op
        // here belongs to the board's workspace.
        const wsId = view().board.workspace_id ?? '';
        // A tag rename lands in the entity store first (#243): the chips
        // resolve names from the store (L2's typed row event), so every
        // chip moves in this frame — the draft patch below covers the
        // settings surfaces that still read the detail.
        if (payload.kind === 'tag-changed') {
          entities.writeTags(payload.workspaceId, [
            { id: payload.tagId, name: payload.name, description: payload.description },
          ]);
        }
        // The roster mirror (#136, the members page's pattern): a relayed
        // roster op's row effect lands in the entity store the same
        // instant it lands in the draft — the drawer's markdown contexts
        // resolve members and teams from the store, so a teammate's
        // rename or membership change must reach it without waiting for
        // the durable snapshot (the canonical test: one row, one frame).
        mirrorRosterToStore(entities, wsId, payload);
        const meId = me()?.id ?? null;
        wsEngine.applyRemote(
          {
            kind: payload.kind,
            guards: guardsForDetailOp(payload, meId),
            tempIds: tempIdsForDetailOp(payload),
            apply: (draft) => applyDetailOp(draft, payload, meId, new Date().toISOString()),
            echo: (durable) => echoDetailOp(durable, payload, meId),
          },
          op.opId,
        );
        // An access change on THIS board targeting ME flips my surface.
        if (
          payload.kind === 'access-changed' &&
          payload.boardId === props.params.boardId &&
          payload.userId === meId
        ) {
          engine.applyRemote(
            {
              kind: payload.kind,
              guards: [ACCESS_ENTITY],
              apply: (draft) => {
                draft.myAccess = payload.access;
              },
              echo: (durable) => durable.myAccess === payload.access,
            },
            op.opId,
          );
        }
        // #123 — a revocation aimed at ME ends my access in this frame.
        // A personal revoke rides the flip above; a team-grant revoke
        // flips nothing by itself, so the verdict flips the board
        // engine's myAccess here (the same guarded hold) — the editing
        // surface drops and the actions module's hadAccess effect evicts.
        // The verdict is optimistic (the relay is a hint): a wrong one
        // reverts on the durable snapshot, which re-adds what RLS still
        // allows. The lock context also learns the revoked board's name
        // must leave this viewer's visible set (#136's private chips).
        if (
          (payload.kind === 'access-changed' || payload.kind === 'team-access') &&
          revokeRemovesMyAccess(payload, {
            meId,
            // The verdict asks about the OP's board: the current board's
            // owner rides the view; any other board's, the store's row
            // (absent when this viewer never opened it — the role and
            // grant halves still decide).
            boardOwnerId:
              payload.boardId === props.params.boardId
                ? view().board.owner_id || null
                : (entities.boardById(payload.boardId)?.owner_id ?? null),
            myRole: wsEngine.view().myRole,
            myTeamIds: new Set(
              wsEngine
                .view()
                .teams.filter((team) => team.members.some((m) => m.user_id === meId))
                .map((team) => team.id),
            ),
            teamGrants: wsEngine.view().teamAccess[payload.boardId] ?? [],
          })
        ) {
          if (payload.kind === 'team-access' && payload.boardId === props.params.boardId) {
            engine.applyRemote(
              {
                kind: payload.kind,
                guards: [ACCESS_ENTITY],
                apply: (draft) => {
                  draft.myAccess = null;
                },
                echo: (durable) => durable.myAccess === null,
              },
              `${op.opId}:revoke`,
            );
          }
          setAccessRevoked({ boardId: payload.boardId, n: (accessRevoked()?.n ?? 0) + 1 });
        }
        // Removed from the workspace while viewing: the page stops being ours.
        if (payload.kind === 'member-removed' && payload.userId === meId) {
          navigate('/');
        }
      } else if ('opId' in op) {
        // An author's write failed: drop the prediction wherever it lives
        // (each engine no-ops on ids it doesn't hold).
        wsEngine.failRemote(op.opId);
        engine.failRemote(op.opId);
      }
    },
  );

  return { wsEngine, wsRelay, accessRevoked };
}

export type WorkspaceSync = ReturnType<typeof createWorkspaceSync>;
