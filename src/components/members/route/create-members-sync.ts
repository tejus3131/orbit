// Extracted from the members route (card #134 slice 3, the #137 board
// pattern): the workspace detail engine and its op plumbing — the shared
// live channel, the entity-store mirror, the relay, the author op path
// and the relay helpers. A helper module (not a component) so the route
// stays a wiring file (L5 rule 6); it is called synchronously from the
// route's setup, so every signal/effect/memo keeps the owner and
// creation order it always had.
import { liveQuery, useNavigate, type RouteProps } from '@solidjs/router';
import { createEffect, createMemo, onCleanup } from 'solid-js';

import { getMe } from '../../../lib/auth';
import { useEntities } from '../../../lib/entity-store';
import { flagValue, useFlags } from '../../../lib/flags/snapshot';
import { createEngine } from '../../../lib/sync';
import { createWorkspaceRt } from '../../../lib/workspaces/rt-detail';
import { createWorkspaceRelay } from '../../../lib/workspace-relay';
import {
  applyDetailOp,
  describeWorkspaceOp,
  echoDetailOp,
  guardsForDetailOp,
  mergeWorkspaceDetail,
  tempIdsForDetailOp,
  wsDescribeContext,
  WS_OPS_KNOWN,
  type WorkspaceOpPayload,
} from '../../../lib/workspace-ops';
import {
  createDetailPollRefresh,
  workspaceStream,
  EMPTY_DETAIL,
  type InviteRole,
  type WorkspaceDetail,
} from '../../../lib/workspaces';
import { useOpFailures } from '../../../lib/op-failures';
import { cachedStream, cachePut } from '../../../lib/cache';
import { inviteRow } from '../invite-row';

export function createMembersSync(props: RouteProps<'/w/:workspaceId/members'>) {
  const navigate = useNavigate();
  const me = createMemo(() => getMe());
  const entities = useEntities();
  // Cold paint (ADR-2, #135): the roster fills from the per-entity cache
  // while the detail snapshot is in flight — fire-and-forget, fill-only
  // (a row the store holds is never regressed); the snapshot's own
  // merge replaces the cached rows in the pass it owns. Param-keyed:
  // navigating to another workspace reuses this component.
  createEffect(
    () => props.params.workspaceId,
    (workspaceId) => {
      void entities.hydrateWorkspaceFromCache(workspaceId);
    },
  );

  // ── the rt v2 workspace source (card #291) ────────────────────────────
  // Flag ON: the workspace topic (via the transport module) folds into the
  // existing detail folds — workspaceStream is never invoked, so no change
  // re-runs the full workspace read. Flag OFF: `rt` stays inert (the
  // transport's gate creates no channel; the v1 stream below runs exactly
  // as before — A7, no third path).
  const flags = useFlags();
  const rtV2 = () => flagValue(flags(), 'rt_v2_workspace');
  const rt = createWorkspaceRt({
    workspaceId: () => props.params.workspaceId,
    enabled: rtV2,
    meId: () => me()?.id ?? null,
    onSelfRemoved: () => navigate('/'),
  });
  onCleanup(() => rt.dispose());

  // One shared live channel: durable snapshots via the SSE producer, provisional ops via the relay.
  const workspaceLive = liveQuery(workspaceStream, 'workspace');
  const engine = createEngine<WorkspaceDetail>({
    // Stale-while-revalidate like the board page's roster engine — same cache
    // key (ws-detail:<id>): a board visit warms this page and vice versa.
    streamSource: (key) =>
      rtV2()
        ? rt.streamSource(key)
        : cachedStream(
            `ws-detail:${key}`,
            () => workspaceLive(key),
            'ws-detail-revalidate',
            'ws-detail-open',
          ),
    key: () => props.params.workspaceId,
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
    // The workspace's roster joins the entity store too (#134 slice 3):
    // members, teams, memberships and access normalize on every durable
    // merge, and guarded rows keep the values the ops already wrote.
    ingest: (detail, keep) => entities.ingestWorkspaceDetail(detail, keep),
    status: () => (rtV2() ? rt.status() : workspaceLive.status(props.params.workspaceId)),
    // The durable poll keeps the roster cache warm. EMPTY — no access or a
    // failed read — never writes: a wrong empty seed is a flash of missing
    // members. Revision-gated (card #308): the O(1) cursor ask decides
    // which tick pays the full snapshot, the cache put and the fork adopt.
    refresh: createDetailPollRefresh({
      workspaceId: () => props.params.workspaceId,
      onFetched: (id, snapshot) => {
        cachePut(`ws-detail:${id}`, snapshot);
        rt.adopt(snapshot);
      },
    }),
  });
  const detail = createMemo(() => (engine.view().workspace.id ? engine.view() : null));
  // The failures tray (#121): op failures stay listed app-wide until
  // dismissed. The members page's ops are never queued (ADR-0022:
  // security-state ops fail loudly offline and never replay), so a
  // session refusal must say the change was not saved (#251).
  useOpFailures().track(engine, 'the members page', { kept: false });

  const isAdmin = () => detail()?.myRole === 'owner' || detail()?.myRole === 'admin';
  const isOwner = () => detail()?.myRole === 'owner';
  const isWsAdmin = () => isAdmin() || isOwner();

  // ── the store mirror (#134 slice 3, the L2 typed row event) ──────────
  // A workspace op's row effect lands in the ENTITY STORE the same
  // instant it lands in the draft: the members page reads the store
  // (one reference), and so does every other surface that resolved its
  // rows from a workspace detail. The draft remains this page's
  // provisional layer; the mirror keeps the shared one from lagging.
  // Invites are not store entities (the slice's ledger holds them out) —
  // their rows stay draft-only.
  const mirrorToStore = (payload: WorkspaceOpPayload, now: string) => {
    const wsId = props.params.workspaceId;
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
            created_at: now,
          },
        ]);
        return;
      case 'member-role':
        entities.writeMembers(wsId, [{ user_id: payload.userId, role: payload.role }]);
        return;
      case 'member-renamed':
        // The one-frame repaint (#134): the roster row, @mention chips and
        // assignee faces all resolve this row from the store.
        entities.writeMembers(wsId, [
          { user_id: payload.userId, display_name: payload.displayName },
        ]);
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
  };

  /** Apply to the draft AND the store — the one apply every op path
   *  (author, relay, relayed team op) runs, so the two can never drift. */
  const applyOp = (payload: WorkspaceOpPayload, draft: WorkspaceDetail) => {
    const now = new Date().toISOString();
    mirrorToStore(payload, now);
    applyDetailOp(draft, payload, me()?.id ?? null, now);
  };

  // ── the relay: author out, provisional in ────────────────────────────
  const relay = createWorkspaceRelay(
    () => props.params.workspaceId,
    () => me(),
    (op) => {
      if ('payload' in op && op.payload && typeof op.payload === 'object') {
        const payload = op.payload as WorkspaceOpPayload;
        if (!WS_OPS_KNOWN.has(payload.kind)) return;
        engine.applyRemote(
          {
            kind: payload.kind,
            guards: guardsForDetailOp(payload, me()?.id ?? null),
            tempIds: tempIdsForDetailOp(payload),
            apply: (draft) => applyOp(payload, draft),
            echo: (durable) => echoDetailOp(durable, payload, me()?.id ?? null),
          },
          op.opId,
        );
        // If *I* was removed, the page stops being mine — go home.
        if (payload.kind === 'member-removed' && payload.userId === me()?.id) {
          navigate('/');
        }
      } else if ('opId' in op) {
        engine.failRemote(op.opId);
      }
    },
  );

  /** Author path: outbox op + relay to the other viewers. The describe closure
   *  (#121) runs at enqueue, while the view still names the member. */
  const runOp = (payload: WorkspaceOpPayload, send: () => Promise<unknown>) => {
    const opId = crypto.randomUUID();
    engine.mutate({
      kind: payload.kind,
      guards: guardsForDetailOp(payload, me()?.id ?? null),
      tempIds: tempIdsForDetailOp(payload),
      describe: () => describeWorkspaceOp(payload, wsDescribeContext(engine.view())),
      apply: (draft) => applyOp(payload, draft),
      send: () =>
        send().catch((error) => {
          relay.broadcastOpFail(opId);
          throw error;
        }),
      echo: (durable) => echoDetailOp(durable, payload, me()?.id ?? null),
    });
    relay.broadcastOp({ opId, payload });
  };

  /** Apply + relay a team op (the author's broadcast doesn't loop back — the echo retires it). */
  const relayTeamOp = (payload: WorkspaceOpPayload) => {
    const opId = crypto.randomUUID();
    engine.applyRemote(
      {
        kind: payload.kind,
        guards: guardsForDetailOp(payload, me()?.id ?? null),
        tempIds: [],
        apply: (draft) => applyOp(payload, draft),
        echo: (durable) => echoDetailOp(durable, payload, me()?.id ?? null),
      },
      opId,
    );
    relay.broadcastOp({ opId, payload });
  };

  /** Apply + relay a fresh (server-minted) invite: this device paints the
   *  full row; the relayed op carries identity and window only. */
  const relayInvite = (
    result: { id: string; token: string; createdAt: string; expiresAt: string },
    email: string,
    role: InviteRole,
  ) => {
    const opId = crypto.randomUUID();
    const payload: WorkspaceOpPayload = {
      kind: 'invite-created',
      id: result.id,
      role,
      createdAt: result.createdAt,
      expiresAt: result.expiresAt,
    };
    engine.applyRemote(
      {
        kind: payload.kind,
        guards: guardsForDetailOp(payload, me()?.id ?? null),
        tempIds: tempIdsForDetailOp(payload),
        apply: (draft) => {
          if (draft.invites.some((i) => i.id === result.id)) return;
          draft.invites = [...draft.invites, inviteRow(result, email, role)];
        },
        echo: (durable) => echoDetailOp(durable, payload, me()?.id ?? null),
      },
      opId,
    );
    relay.broadcastOp({ opId, payload });
  };

  return { engine, detail, me, isAdmin, isOwner, isWsAdmin, runOp, relayTeamOp, relayInvite };
}
