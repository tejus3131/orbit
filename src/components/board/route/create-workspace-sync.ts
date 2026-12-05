// Extracted from the board route (card #137): the workspace-detail engine
// — members, roles, and per-board access overrides — that powers the
// settings drawer, plus the active-workspace follow effect and the
// workspace relay. A helper module (not a component) so the route stays a
// wiring file (L5 rule 6); called synchronously from the route's setup,
// so every signal/effect/memo keeps its owner and creation order.
import { liveQuery, revalidate, type RouteProps } from '@solidjs/router';
import { createEffect } from 'solid-js';

import { cachedStream } from '../../../lib/cache';
import { createWorkspaceRelay } from '../../../lib/workspace-relay';
import {
  applyDetailOp,
  echoDetailOp,
  guardsForDetailOp,
  mergeWorkspaceDetail,
  tempIdsForDetailOp,
  WS_OPS_KNOWN,
  type WorkspaceOpPayload,
} from '../../../lib/workspace-ops';
import {
  getMyWorkspaces,
  getWorkspaceSnapshot,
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

  // ── workspace detail: members, roles, and per-board access overrides ──
  // Powers the settings drawer's grant UI. Durable snapshots arrive on the
  // workspace stream; provisional ops on the relay below. The key follows
  // the board's workspace (null until the board snapshot lands — the engine
  // simply re-keys when it appears).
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
        () => workspaceLive(key),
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
    status: () => workspaceLive.status(view().board.workspace_id ?? ''),
    refresh: async () => {
      const wsId = view().board.workspace_id;
      return wsId ? ((await getWorkspaceSnapshot(wsId)) ?? EMPTY_DETAIL) : EMPTY_DETAIL;
    },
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

  return { wsEngine, wsRelay };
}

export type WorkspaceSync = ReturnType<typeof createWorkspaceSync>;
