// Extracted from the board route (card #137): the settings drawer's
// half of the page — the workspace-detail memo and role gates, the
// workspace op author path (wsRunOp) and its relay mirrors, the
// effective-access resolver, the board retire flow, and the comment
// relay halves (postComment/commentFailed). A helper module (not a
// component) so the route stays a wiring file (L5 rule 6); called
// synchronously from the route's setup, so every signal/effect/memo
// keeps its owner and creation order.
import { revalidate, type RouteProps } from '@solidjs/router';
import { createEffect, createMemo, createSignal } from 'solid-js';

import { retireBoard as retireBoardServer } from '../../../lib/boards';
import { errorMessage } from '../../../lib/error-message';
import { ACCESS_ENTITY } from '../../../lib/sync';
import {
  accessKey,
  applyDetailOp,
  describeWorkspaceOp,
  echoDetailOp,
  guardsForDetailOp,
  openBoardAccessLost,
  tempIdsForDetailOp,
  wsDescribeContext,
  type AccessChangedOp,
  type WorkspaceOpPayload,
} from '../../../lib/workspace-ops';
import { applyBoardOp, echoBoardOp, guardsFor, tempIdsFor } from '../../../lib/board-ops';
import { setBoardAccess, type Member } from '../../../lib/workspaces';
import { showToast } from '../../../lib/toasts';
import type { BoardSync, CommentOp } from './create-board-sync';
import type { WorkspaceSync } from './create-workspace-sync';

export function createBoardActions(
  props: RouteProps<'/w/:workspaceId/b/:boardId'>,
  sync: BoardSync,
  ws: WorkspaceSync,
) {
  const { view, me, engine, presence, navigate, entities } = sync;
  const { wsEngine, wsRelay } = ws;

  const [settingsError, setSettingsError] = createSignal<string | null>(null);
  const detail = createMemo(() => wsEngine.view());
  // Membership-loss fall-back: once this viewer HAD a workspace role here
  // and the live detail loses it (removed, left, or the workspace was
  // deleted — the stream ends empty), fall back to the workspace picker.
  let hadRoleHere = false;
  createEffect(
    () => detail().myRole,
    (role) => {
      if (role) {
        hadRoleHere = true;
        return;
      }
      if (!hadRoleHere) return; // still loading — nothing lost yet
      revalidate('workspaces');
      revalidate('boards');
      navigate('/home');
    },
  );
  const myRole = () => detail().myRole;
  const iCreatedBoard = () =>
    view().board.created_by ===
    entities.personIdOf(view().board.workspace_id ?? '', me()?.id ?? '');
  // #123 — the in-frame 403 verdict: true from the moment this viewer's
  // access to the CURRENT board ends under them (the relayed revocation
  // verdict in create-workspace-sync flips the guarded myAccess, or a
  // denied durable snapshot says the same) until access returns. The
  // board route renders its 403 face while it holds — the criterion asks
  // the open board to SHOW the 403 state on revoke, not to navigate
  // away — and the verdict is optimistic exactly like the myAccess flip:
  // a wrong one reverts when the durable snapshot (or a re-grant, which
  // lands live through the same relay) re-adds what RLS still allows.
  const [accessLost, setAccessLost] = createSignal(false);
  // Access-loss fall-back (#123): once this viewer HAD access to this
  // board and the live board loses it — a revoked personal override or
  // team grant flips the guarded myAccess (the relay's verdict in
  // create-workspace-sync), or a denied durable snapshot says the same —
  // show the 403 state in-frame and drop the board from the dashboard
  // lists. Role-based access never ends (an override's removal lets the
  // role speak), so the board's owner and workspace owners/admins stay.
  // The flag resets per board, and only a snapshot for the CURRENT board
  // can arm or clear: a board-to-board hop to a board this viewer cannot
  // see is the 403 face's job, not a verdict (its first observation is
  // the old board's access, mid-hop).
  let hadAccessHere = false;
  createEffect(
    () => [props.params.boardId, view().board.id, view().myAccess] as const,
    ([boardId, snapshotId, access], prev) => {
      if (!prev || boardId !== prev[0]) {
        hadAccessHere = false;
        setAccessLost(false);
      }
      if (boardId !== snapshotId) return; // mid-hop — not this board's verdict
      if (access) {
        hadAccessHere = true;
        // A re-grant (the relay flips myAccess back) returns the board
        // live — the durable snapshot's resync lands right behind it.
        setAccessLost(false);
        return;
      }
      if (!hadAccessHere) return; // still loading — nothing lost yet
      const role = detail().myRole;
      const lost = openBoardAccessLost({
        access,
        hadAccess: true,
        myRole: role,
        isBoardOwner: iCreatedBoard(),
      });
      if (!lost) return;
      revalidate('workspaces');
      revalidate('boards');
      setAccessLost(true);
    },
  );
  const isWsAdmin = () => myRole() === 'owner' || myRole() === 'admin';
  // The retire right is the delete right (#268): the member creator or a
  // workspace owner/admin — the RPC re-checks the same ladder.
  const canRetireBoard = () => iCreatedBoard() || isWsAdmin();
  /** The viewer's workspace delete role on this board (owners/admins may
   *  delete others' messages — not edit them; 0057). */
  const myWsRole = () => {
    const role = myRole();
    return role === 'owner' || role === 'admin' ? role : null;
  };
  /** The viewer team(s) they ADMIN with edit access to this board — team
   *  admins may delete on boards their team edits (0057). First match. */
  const myTeamAdminOnBoard = createMemo(() => {
    const meId = me()?.id ?? null;
    if (!meId) return null;
    for (const grant of detail().teamAccess[props.params.boardId] ?? []) {
      if (grant.access !== 'edit') continue;
      const team = detail().teams.find((t) => t.id === grant.teamId);
      if (team && team.members.some((m) => m.user_id === meId && m.role === 'admin')) {
        return { teamId: team.id, teamName: team.name };
      }
    }
    return null;
  });

  /** Author path for a workspace op (settings drawer): outbox op + relay.
   *  The author's own board engine flip for self-targeting ops rides along
   *  (their broadcast doesn't loop back to them). */
  const wsRunOp = (payload: WorkspaceOpPayload, send: () => Promise<unknown>) => {
    const opId = crypto.randomUUID();
    const meId = me()?.id ?? null;
    wsEngine.mutate({
      kind: payload.kind,
      guards: guardsForDetailOp(payload, meId),
      tempIds: tempIdsForDetailOp(payload),
      describe: () => describeWorkspaceOp(payload, wsDescribeContext(detail())),
      apply: (draft) => applyDetailOp(draft, payload, meId, new Date().toISOString()),
      send: () =>
        send().catch((error) => {
          wsRelay.broadcastOpFail(opId);
          throw error;
        }),
      echo: (durable) => echoDetailOp(durable, payload, meId),
    });
    wsRelay.broadcastOp({ opId, payload });
    // Self-targeting access change: flip my own board engine too.
    if (
      payload.kind === 'access-changed' &&
      payload.boardId === props.params.boardId &&
      payload.userId === meId
    ) {
      engine.applyRemote(
        {
          kind: 'access-changed',
          guards: [ACCESS_ENTITY],
          apply: (draft) => {
            draft.myAccess = payload.access;
          },
          echo: (durable) => durable.myAccess === payload.access,
        },
        `${opId}:self`,
      );
    }
    return opId;
  };

  /** Grant a member none/view/write on THIS board — instant for everyone. */
  const changeAccess = (userId: string, access: 'edit' | 'view' | null) => {
    setSettingsError(null);
    const payload: AccessChangedOp = {
      kind: 'access-changed',
      boardId: props.params.boardId,
      userId,
      access,
    };
    wsRunOp(payload, () => setBoardAccess({ boardId: props.params.boardId, userId, access }));
  };

  /** A team's board access changed (settings drawer): mirror it on the
   *  relay so every open board settings + members page updates instantly. */
  const relayTeamAccess = (teamId: string, access: 'edit' | 'view' | null) => {
    const payload: WorkspaceOpPayload = {
      kind: 'team-access',
      boardId: props.params.boardId,
      teamId,
      access,
    };
    const opId = crypto.randomUUID();
    wsEngine.applyRemote(
      {
        kind: payload.kind,
        guards: guardsForDetailOp(payload, null),
        tempIds: [],
        apply: (draft) => applyDetailOp(draft, payload, null, new Date().toISOString()),
        echo: (durable) => echoDetailOp(durable, payload, null),
      },
      opId,
    );
    wsRelay.broadcastOp({ opId, payload });
  };

  /** A TEAM mention-grant landed: mirror it on the relay. */
  const relayTeamMentionGrant = (teamIds: string[]) => {
    for (const teamId of teamIds) {
      const payload: WorkspaceOpPayload = {
        kind: 'team-access',
        boardId: props.params.boardId,
        teamId,
        access: 'edit',
      };
      const opId = crypto.randomUUID();
      wsEngine.applyRemote(
        {
          kind: payload.kind,
          guards: guardsForDetailOp(payload, null),
          tempIds: [],
          apply: (draft) => applyDetailOp(draft, payload, null, new Date().toISOString()),
          echo: (durable) => echoDetailOp(durable, payload, null),
        },
        opId,
      );
      wsRelay.broadcastOp({ opId, payload });
    }
  };

  /** A mention-grant landed (from the card drawer): mirror it on the
   *  workspace relay so open settings drawers and member lists update
   *  instantly — the write itself already happened server-side. */
  const relayMentionGrant = (userIds: string[]) => {
    const meId = me()?.id ?? null;
    for (const userId of userIds) {
      const payload: AccessChangedOp = {
        kind: 'access-changed',
        boardId: props.params.boardId,
        userId,
        access: 'edit',
      };
      const opId = crypto.randomUUID();
      wsEngine.applyRemote(
        {
          kind: payload.kind,
          guards: guardsForDetailOp(payload, meId),
          tempIds: tempIdsForDetailOp(payload),
          apply: (draft) => applyDetailOp(draft, payload, meId, new Date().toISOString()),
          echo: (durable) => echoDetailOp(durable, payload, meId),
        },
        opId,
      );
      wsRelay.broadcastOp({ opId, payload });
    }
  };

  /** Effective access on this board — mirrors user_board_access(): a
   *  personal override beats everything; the board creator and workspace
   *  owners/admins always edit; then team grants fill the gap. */
  const effectiveAccess = (member: Member): 'edit' | 'view' | null => {
    const override = detail().access[accessKey(props.params.boardId, member.user_id)] ?? null;
    if (override) return override;
    if (
      view().board.created_by === member.person_id ||
      member.role === 'owner' ||
      member.role === 'admin'
    ) {
      return 'edit';
    }
    const myTeams = new Set(
      detail()
        .teams.filter((team) => team.members.some((m) => m.user_id === member.user_id))
        .map((team) => team.id),
    );
    const grants = (detail().teamAccess[props.params.boardId] ?? [])
      .filter((grant) => myTeams.has(grant.teamId))
      .map((grant) => grant.access);
    if (grants.includes('edit')) return 'edit';
    if (grants.includes('view')) return 'view';
    return null;
  };

  /** Every member's override is adjustable by ws admins — a leftover
   *  personal 'view' (e.g. from member days, before a promotion) outranks
   *  the workspace role in user_board_access and would freeze an admin;
   *  setting it back to None lets the role speak (promotions also strip
   *  overrides server-side). */
  const isGrantable = (_member: Member) => true;

  const [deleting, setDeleting] = createSignal(false);
  /** Retire this board (#268): off the live surfaces, read-only, nothing
   *  lost — the server refuses while any card is still open, and the
   *  RPC re-checks the right (creator or ws owner/admin). */
  const retireBoard = async () => {
    setSettingsError(null);
    setDeleting(true);
    try {
      await retireBoardServer(props.params.boardId);
      // Relay-after-ack (server-minted identity): open dashboards drop
      // the board in one frame; the durable echo covers everyone else.
      wsRelay.broadcastOp({
        opId: crypto.randomUUID(),
        payload: {
          kind: 'board-retired',
          boardId: props.params.boardId,
          name: view().board.name,
        },
      });
      showToast({ message: `Retired “${view().board.name}”. Settings can bring it back.` });
      navigate('/home');
    } catch (error) {
      setDeleting(false);
      setSettingsError(errorMessage(error, 'Could not retire the board'));
    }
  };

  /** The board-side half of a posted comment: the card's stats bump rides
   *  the SAME relay op id everywhere — author and receivers apply it as one
   *  provisional op under one identity. The WRITE belongs to the drawer's
   *  engine alone (one insert); this half never sends, so the echo retires
   *  it and a failure reverts it via commentFailed below. */
  const postComment = (payload: CommentOp, relayOpId: string) => {
    // #134 — the store's row decodes the stats bump with the view's.
    entities.writeBoardOp(payload, new Date().toISOString());
    engine.applyRemote(
      {
        kind: payload.kind,
        guards: guardsFor(payload),
        tempIds: tempIdsFor(payload),
        apply: (draft) => applyBoardOp(draft, payload, new Date().toISOString()),
        echo: (durable) => echoBoardOp(durable, payload),
      },
      relayOpId,
    );
    presence.broadcastOp({ opId: relayOpId, payload });
  };

  /** The drawer's insert failed: revert the stats bump here and at peers. */
  const commentFailed = (relayOpId: string) => {
    engine.failRemote(relayOpId);
    presence.broadcastOpFail(relayOpId);
  };

  return {
    settingsError,
    setSettingsError,
    detail,
    accessLost,
    isWsAdmin,
    canRetireBoard,
    myWsRole,
    myTeamAdminOnBoard,
    changeAccess,
    relayTeamAccess,
    relayTeamMentionGrant,
    relayMentionGrant,
    effectiveAccess,
    isGrantable,
    deleting,
    retireBoard,
    postComment,
    commentFailed,
  };
}

export type BoardActions = ReturnType<typeof createBoardActions>;
