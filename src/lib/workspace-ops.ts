// The workspace op registry: the same relay-and-reconcile pattern the
// board page uses (see board-ops.ts), applied to workspace life — invites
// sent/revoked, members joining/leaving/removed, role changes, per-board
// access overrides, and the dashboard's board create/delete.
//
// Two engines listen on the same workspace relay channel, each applying
// the kinds it knows (unknown kinds are ignored — a board page listener
// doesn't care about invites, and older/newer clients stay compatible):
//   * the MEMBERS page engine over WorkspaceDetail
//   * the DASHBOARD engine over BoardsSnapshot (board create/delete)
// plus the BOARD page, which listens for access-changed so a viewer↔editor
// flip lands instantly on an open board.
//
// Trust model: relays are display hints, never truth. A payload's author
// is not authenticated by the channel, so nothing here can grant anything —
// writes go through server functions under RLS, the echo retires ops the
// database confirms, and anything unconfirmed silently reverts.
import type { BoardsSnapshot, BoardSummary } from './boards';
import { tagGuard } from './sync/types';
import type { InviteRole, Member, WorkspaceDetail, WorkspaceRole } from './workspaces';

/** Relay ops carry identity and display fields only; receivers read the
 *  rest through their own queries when the durable echo lands. */
export type InviteCreatedOp = {
  kind: 'invite-created';
  id: string;
  role: InviteRole;
  createdAt: string;
  expiresAt: string;
};
export type InviteRevokedOp = { kind: 'invite-revoked'; inviteId: string };
export type MemberJoinedOp = {
  kind: 'member-joined';
  userId: string;
  role: WorkspaceRole;
  displayName: string | null;
  avatarUrl: string | null;
};
export type MemberRoleOp = { kind: 'member-role'; userId: string; role: WorkspaceRole };
export type MemberRemovedOp = { kind: 'member-removed'; userId: string };
/** A member's display-name rename (#134) — the owner's own edit on
 *  /profile. The wire carries the member id and the new display name
 *  only (the display name is already public in-workspace); receivers
 *  patch the store's roster row through `writeMembers`, so the roster
 *  rows, @mention chips and assignee faces repaint in one frame from
 *  the one write. Relay-only (like member-joined): there is no MCP
 *  surface and no SQL op — the author's client announces it, the
 *  durable poll reconciles. */
export type MemberRenamedOp = {
  kind: 'member-renamed';
  userId: string;
  /** The saved display name — may be '' (the profile form allows
   *  clearing; the app falls back to the email). */
  displayName: string | null;
};
export type AccessChangedOp = {
  kind: 'access-changed';
  boardId: string;
  userId: string;
  access: 'edit' | 'view' | null;
};
export type BoardCreatedOp = { kind: 'board-created'; board: BoardSummary };
export type BoardDeletedOp = { kind: 'board-deleted'; boardId: string };
/** A board left the live surfaces (#268): off the dashboard and pickers,
 *  read-only, everything kept. `name` rides the payload because the
 *  receiver's snapshot may not hold the row anymore. */
export type BoardRetiredOp = { kind: 'board-retired'; boardId: string; name: string };
/** A retired board came back (#268) — revivable by the same people who
 *  could retire it. */
export type BoardRevivedOp = { kind: 'board-revived'; boardId: string; name: string };
export type TeamCreatedOp = {
  kind: 'team-created';
  teamId: string;
  name: string;
  description: string;
};
export type TeamDeletedOp = { kind: 'team-deleted'; teamId: string };
export type TeamMemberOp = {
  kind: 'team-member';
  teamId: string;
  userId: string;
  /** null = removed. */
  role: 'admin' | 'member' | null;
};
export type TeamAccessOp = {
  kind: 'team-access';
  boardId: string;
  teamId: string;
  access: 'edit' | 'view' | null;
};

/** A workspace-level policy the owner changed: who can create boards,
 *  and/or the invite domain allowlist. The members/settings surface
 *  applies it instantly; the dashboard revalidates its workspaces query
 *  so the create-board button follows the policy live. */
export type WsPolicyChangedOp = {
  kind: 'ws-policy-changed';
  boardCreation?: 'admins' | 'team_admins' | 'everyone';
  inviteDomains?: string[];
};

/** A tag rename (or description change) from the per-tag page (#243).
 *  Carries the SERVER-CONFIRMED full row: receivers write the entity
 *  store directly — the L2 typed row event — and hold the detail
 *  draft's row as a provisional until the durable poll echoes it. The
 *  workspace stream no longer re-reads for a rename, so nothing else
 *  re-delivers it (J6: the one-row change flows through this payload,
 *  never through a workspace-wide re-read+re-push). */
export type TagChangedOp = {
  kind: 'tag-changed';
  tagId: string;
  workspaceId: string;
  name: string;
  description: string;
};

/** The workspace's board-access decision point (#123): an access
 *  revocation op — a personal override removed (`access-changed`, null)
 *  or a team grant removed (`team-access`, null) — may end THIS viewer's
 *  access to the board. The relay is a display hint, so the verdict only
 *  ever EVICTS optimistically; the durable snapshot (RLS's own answer)
 *  re-adds a board the hint was wrong about. What each surface knows:
 *  the workspace role and the board's owner are reliable everywhere; the
 *  team-grant list is only as complete as the surface's RLS-visible rows
 *  (a plain member may see none), so a team-based "no" is best-effort. */
export type RevokeContext = {
  meId: string | null;
  boardOwnerId: string | null;
  myRole: WorkspaceRole | null;
  myTeamIds: ReadonlySet<string>;
  /** The team grants on this board the surface can see (the op's own
   *  removal NOT yet subtracted). Unused for access-changed. */
  teamGrants: ReadonlyArray<{ teamId: string; access: 'edit' | 'view' }>;
};

/** True when a relayed revocation ends this viewer's access to the board.
 *  Role-based access (the board's owner, a workspace owner/admin) never
 *  ends — an override's removal just lets the role speak. A team-grant
 *  revocation ends it only when no other grant the viewer can see still
 *  covers one of their teams. Grants (non-null access) never evict. */
export function revokeRemovesMyAccess(
  payload: AccessChangedOp | TeamAccessOp,
  ctx: RevokeContext,
): boolean {
  if (payload.access !== null || !ctx.meId) return false;
  if (ctx.boardOwnerId === ctx.meId) return false;
  if (ctx.myRole === 'owner' || ctx.myRole === 'admin') return false;
  if (payload.kind === 'access-changed') return payload.userId === ctx.meId;
  if (!ctx.myTeamIds.has(payload.teamId)) return false;
  return !ctx.teamGrants.some(
    (grant) => grant.teamId !== payload.teamId && ctx.myTeamIds.has(grant.teamId),
  );
}

/** #123 — the grant-side reconcile verdict for the board page's lock
 *  context (the private-chip gate): merge the workspace detail's live
 *  board set into the page's one-shot board list, GROWTH ONLY. A board
 *  the detail holds that the list lacks has just become visible to this
 *  viewer (a grant landed — their workspace stream re-read the detail
 *  under RLS); its chips unlock in-frame. Removal is deliberately NOT
 *  here: that is the revoke prune's job, and reconciling removals
 *  against the stale-while-revalidate detail would wrongly re-lock live
 *  chips whenever the cached detail lags the one-shot lists. Returns the
 *  merged list, or null when nothing grew. */
export function grantGrowsBoardContext(
  context: ReadonlyArray<{ id: string; name: string }>,
  detailBoards: ReadonlyArray<{ id: string; name: string }>,
): { id: string; name: string }[] | null {
  const known = new Set(context.map((board) => board.id));
  const added = detailBoards.filter((board) => !known.has(board.id));
  if (added.length === 0) return null;
  return [...context, ...added];
}

/** #123 — the in-frame 403 verdict for the OPEN board: true when this
 *  viewer, who HAD access, now shows none on the live view. The optimistic
 *  twin of `revokeRemovesMyAccess`'s guard: role-based access never ends
 *  (the board's owner, a workspace owner/admin), a still-loading view
 *  (`hadAccess` false) has lost nothing, and any access — including the
 *  re-grant the relay flips back — keeps the board live. */
export function openBoardAccessLost(args: {
  access: 'edit' | 'view' | null;
  hadAccess: boolean;
  myRole: WorkspaceRole | null;
  isBoardOwner: boolean;
}): boolean {
  if (args.access) return false;
  if (!args.hadAccess) return false;
  if (args.isBoardOwner) return false;
  return args.myRole !== 'owner' && args.myRole !== 'admin';
}

export type WorkspaceOpPayload =
  | InviteCreatedOp
  | InviteRevokedOp
  | MemberJoinedOp
  | MemberRoleOp
  | MemberRemovedOp
  | MemberRenamedOp
  | AccessChangedOp
  | BoardCreatedOp
  | BoardDeletedOp
  | BoardRetiredOp
  | BoardRevivedOp
  | TeamCreatedOp
  | TeamDeletedOp
  | TeamMemberOp
  | TeamAccessOp
  | WsPolicyChangedOp
  | TagChangedOp;

/** What travels over the workspace relay (ephemeral — never trusted). */
export type WorkspaceOp = { opId: string; payload: WorkspaceOpPayload };

/** The vocabulary — receivers ignore anything else (older/newer peers). */
export const WS_OPS_KNOWN: ReadonlySet<string> = new Set<WorkspaceOpPayload['kind']>([
  'invite-created',
  'invite-revoked',
  'member-joined',
  'member-role',
  'member-removed',
  'member-renamed',
  'access-changed',
  'board-created',
  'board-deleted',
  'board-retired',
  'board-revived',
  'team-created',
  'team-deleted',
  'team-member',
  'team-access',
  'ws-policy-changed',
  'tag-changed',
]);

// ── describe: the op's human summary (#121) ────────────────────────────────
// Same contract as board-ops.ts: the enqueue-time summary a failed
// write shows ("Couldn't change Priya's role to admin"). Workspace ops
// enqueue from three surfaces with different views (members page and
// settings drawer hold a WorkspaceDetail; the dashboard holds a
// BoardsSnapshot), so the name lookups arrive as a context the caller
// builds from whatever it has — a missing lookup degrades to generic
// copy, never to a bare id.

/** The name lookups describe() may use — all optional. */
export type WsDescribeContext = {
  memberName?: (userId: string) => string | null;
  inviteEmail?: (inviteId: string) => string | null;
  boardName?: (boardId: string) => string | null;
  teamName?: (teamId: string) => string | null;
};

/** A detail view → describe context (members page, settings drawer). */
export function wsDescribeContext(detail: WorkspaceDetail): WsDescribeContext {
  return {
    memberName: (userId) => detail.members.find((m) => m.user_id === userId)?.display_name ?? null,
    inviteEmail: (inviteId) => detail.invites.find((i) => i.id === inviteId)?.email ?? null,
    boardName: (boardId) => detail.boards.find((b) => b.id === boardId)?.name ?? null,
    teamName: (teamId) => detail.teams.find((t) => t.id === teamId)?.name ?? null,
  };
}

type WsOpDescribers = {
  [K in WorkspaceOpPayload['kind']]: (
    payload: Extract<WorkspaceOpPayload, { kind: K }>,
    ctx: WsDescribeContext,
  ) => string;
};

/** `“Name”` when the lookup found one, `fallback` when it didn't. */
function quoted(name: string | null | undefined, fallback: string): string {
  return name ? `“${name}”` : fallback;
}

export const DESCRIBE_WS_OP: WsOpDescribers = {
  'invite-created': () => 'send that invite',
  'invite-revoked': (p, ctx) =>
    `revoke the invite for ${ctx.inviteEmail?.(p.inviteId) ?? 'that invite'}`,
  'member-joined': (p) => `add ${p.displayName ?? 'a teammate'} to the workspace`,
  'member-role': (p, ctx) =>
    `change ${ctx.memberName?.(p.userId) ?? 'that member'}’s role to ${p.role}`,
  'member-removed': (p, ctx) =>
    `remove ${ctx.memberName?.(p.userId) ?? 'that member'} from the workspace`,
  'member-renamed': (p) =>
    `rename ${p.displayName ? `them to ${quoted(p.displayName, 'their new name')}` : 'their display name'}`,
  'access-changed': (p, ctx) => {
    const who = ctx.memberName?.(p.userId) ?? 'that member';
    const on = quoted(ctx.boardName?.(p.boardId), '');
    return p.access === null
      ? `remove ${who}’s board access${on && ` on ${on}`}`
      : `set ${who} to ${p.access} access${on && ` on ${on}`}`;
  },
  'board-created': (p) => `create board “${p.board.name}”`,
  // The dashboard's delete button is a retire underneath (#268) — the
  // queued kind keeps its name (outbox vocabulary), the sentence tells
  // the person what actually happens.
  'board-deleted': (p, ctx) => `retire board ${quoted(ctx.boardName?.(p.boardId), 'that board')}`,
  'board-retired': (p) => `retire board ${quoted(p.name, 'that board')}`,
  'board-revived': (p) => `revive board ${quoted(p.name, 'that board')}`,
  'team-created': (p) => `create team “${p.name}”`,
  'team-deleted': (p, ctx) => `delete team ${quoted(ctx.teamName?.(p.teamId), 'that team')}`,
  'team-member': (p, ctx) => {
    const who = ctx.memberName?.(p.userId) ?? 'that member';
    const team = quoted(ctx.teamName?.(p.teamId), 'that team');
    return p.role === null
      ? `remove ${who} from team ${team}`
      : `make ${who} team ${p.role} of ${team}`;
  },
  'team-access': (p, ctx) => {
    const team = quoted(ctx.teamName?.(p.teamId), 'that team');
    const on = quoted(ctx.boardName?.(p.boardId), '');
    return p.access === null
      ? `remove team ${team}’s board access${on && ` on ${on}`}`
      : `set team ${team} to ${p.access} access${on && ` on ${on}`}`;
  },
  'ws-policy-changed': (p) =>
    p.boardCreation !== undefined && p.inviteDomains !== undefined
      ? 'save workspace settings'
      : p.boardCreation !== undefined
        ? 'change who can create boards'
        : 'save the invite domain settings',
  'tag-changed': (p) => `rename the tag to ${quoted(p.name, 'its new name')}`,
};

/** The enqueue-time human summary for a workspace op (#121). */
export function describeWorkspaceOp(payload: WorkspaceOpPayload, ctx: WsDescribeContext): string {
  return DESCRIBE_WS_OP[payload.kind](payload as never, ctx);
}
/** Entity guard for "my own membership row / role" (the receiver's view of
 *  itself flips when the op targets them). */
export const ME_ENTITY = 'me';
export const accessKey = (boardId: string, userId: string) => `${boardId}:${userId}`;

// ── members page engine (WorkspaceDetail) ─────────────────────────────────

export function guardsForDetailOp(payload: WorkspaceOpPayload, meId: string | null): string[] {
  const selfHit =
    (payload.kind === 'member-role' || payload.kind === 'member-removed') &&
    payload.userId === meId;
  const base = (() => {
    switch (payload.kind) {
      case 'invite-created':
        return [payload.id];
      case 'invite-revoked':
        return [payload.inviteId];
      case 'member-joined':
        return [payload.userId];
      case 'member-role':
      case 'member-removed':
      case 'member-renamed':
        return [payload.userId];
      case 'access-changed':
        return [accessKey(payload.boardId, payload.userId)];
      case 'team-created':
        return [`team:${payload.teamId}`];
      case 'team-deleted':
        return [`team:${payload.teamId}`];
      case 'team-member':
        return [`team:${payload.teamId}:${payload.userId}`];
      case 'team-access':
        return [`team-access:${payload.boardId}:${payload.teamId}`];
      // The revived row's one-frame home (#268): until the durable
      // snapshot carries it, the merge must not drop it back out.
      case 'board-revived':
        return [payload.boardId];
      case 'tag-changed':
        // The entity key (#134 slice 3): the tag rows live in the store,
        // so the rename's guard names the store row — a stale detail
        // whose read predates the op can never revert it.
        return [tagGuard(payload.tagId)];
      case 'ws-policy-changed':
        return ['ws-policy'];
      default:
        return []; // board ops don't apply to this snapshot
    }
  })();
  return selfHit ? [...base, ME_ENTITY] : base;
}

export function tempIdsForDetailOp(payload: WorkspaceOpPayload): string[] {
  return payload.kind === 'invite-created' || payload.kind === 'member-joined'
    ? [payload.kind === 'invite-created' ? payload.id : payload.userId]
    : [];
}

export function applyDetailOp(
  draft: WorkspaceDetail,
  payload: WorkspaceOpPayload,
  meId: string | null,
  now: string,
): void {
  switch (payload.kind) {
    case 'invite-created': {
      // No provisional row: the durable echo paints it. The op still
      // claims its guard (see guardsForDetailOp).
      return;
    }
    case 'invite-revoked':
      draft.invites = draft.invites.filter((i) => i.id !== payload.inviteId);
      return;
    case 'member-joined': {
      if (!draft.members.some((m) => m.user_id === payload.userId)) {
        const member: Member = {
          user_id: payload.userId,
          person_id: '',
          role: payload.role,
          display_name: payload.displayName,
          username: null,
          email: null,
          avatar_url: payload.avatarUrl,
          created_at: now,
        };
        draft.members = [...draft.members, member];
      }
      return;
    }
    case 'member-role': {
      draft.members = draft.members.map((m) =>
        m.user_id === payload.userId ? { ...m, role: payload.role } : m,
      );
      if (payload.userId === meId) draft.myRole = payload.role;
      return;
    }
    case 'member-removed': {
      draft.members = draft.members.filter((m) => m.user_id !== payload.userId);
      const next: Record<string, 'edit' | 'view'> = {};
      for (const [key, value] of Object.entries(draft.access)) {
        if (!key.endsWith(`:${payload.userId}`)) next[key] = value;
      }
      draft.access = next;
      return;
    }
    case 'member-renamed': {
      // A display-name patch: only the name moves — role, avatar, email
      // and joined-at stay exactly as the draft holds them.
      draft.members = draft.members.map((m) =>
        m.user_id === payload.userId ? { ...m, display_name: payload.displayName } : m,
      );
      return;
    }
    case 'access-changed': {
      const key = accessKey(payload.boardId, payload.userId);
      const next = { ...draft.access };
      if (payload.access === null) delete next[key];
      else next[key] = payload.access;
      draft.access = next;
      return;
    }
    case 'team-created': {
      if (!draft.teams.some((team) => team.id === payload.teamId)) {
        draft.teams = [
          ...draft.teams,
          { id: payload.teamId, name: payload.name, description: payload.description, members: [] },
        ].sort((a, b) => a.name.localeCompare(b.name));
      }
      return;
    }
    case 'team-deleted': {
      draft.teams = draft.teams.filter((team) => team.id !== payload.teamId);
      for (const key of Object.keys(draft.teamAccess)) {
        draft.teamAccess[key] = draft.teamAccess[key].filter((g) => g.teamId !== payload.teamId);
      }
      return;
    }
    case 'team-member': {
      const team = draft.teams.find((entry) => entry.id === payload.teamId);
      if (!team) return;
      const members = team.members.filter((member) => member.user_id !== payload.userId);
      if (payload.role !== null) {
        members.push({ user_id: payload.userId, role: payload.role });
      }
      team.members = members;
      return;
    }
    case 'team-access': {
      const next = { ...draft.teamAccess };
      const list = (next[payload.boardId] ?? []).filter((g) => g.teamId !== payload.teamId);
      if (payload.access !== null) list.push({ teamId: payload.teamId, access: payload.access });
      next[payload.boardId] = list;
      draft.teamAccess = next;
      return;
    }
    case 'ws-policy-changed': {
      if (payload.boardCreation !== undefined) {
        draft.workspace = { ...draft.workspace, board_creation: payload.boardCreation };
      }
      if (payload.inviteDomains !== undefined) {
        draft.workspace = { ...draft.workspace, invite_domains: payload.inviteDomains };
      }
      return;
    }
    case 'tag-changed': {
      // The row is server-confirmed (the payload rides the ack value), so
      // upsert unconditionally — unknown ids join the vocabulary rather
      // than being dropped (a rename racing a create resolves either way).
      const next = draft.tags.filter((t) => t.id !== payload.tagId);
      next.push({ id: payload.tagId, name: payload.name, description: payload.description });
      next.sort((a, b) => a.name.localeCompare(b.name));
      draft.tags = next;
      return;
    }
    // #268 — a revive is the one board op this surface applies itself:
    // the row is already in retiredBoards (no invention), so it returns
    // to the live list in one frame. A retire rides the durable stream
    // (the boards wake is wired) — applying it here would fight a
    // pre-retire snapshot merge for the row.
    case 'board-revived': {
      const retired = draft.retiredBoards.find((b) => b.id === payload.boardId);
      if (!retired) return;
      draft.retiredBoards = draft.retiredBoards.filter((b) => b.id !== payload.boardId);
      if (!draft.boards.some((b) => b.id === payload.boardId)) {
        draft.boards = [...draft.boards, { id: retired.id, name: retired.name }].sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      }
      return;
    }
    default:
      return; // board ops live on the dashboard engine, not this snapshot
  }
}

export function echoDetailOp(
  durable: WorkspaceDetail,
  payload: WorkspaceOpPayload,
  meId: string | null,
): boolean {
  switch (payload.kind) {
    case 'invite-created':
      return durable.invites.some((i) => i.id === payload.id);
    case 'invite-revoked':
      return !durable.invites.some((i) => i.id === payload.inviteId);
    case 'member-joined':
      return durable.members.some((m) => m.user_id === payload.userId);
    case 'member-role': {
      const member = durable.members.find((m) => m.user_id === payload.userId);
      if (!member || member.role !== payload.role) return false;
      if (payload.userId === meId) return durable.myRole === payload.role;
      return true;
    }
    case 'member-removed': {
      if (durable.members.some((m) => m.user_id === payload.userId)) return false;
      if (payload.userId === meId) return durable.myRole === null;
      return true;
    }
    case 'member-renamed': {
      // The durable snapshot's read must postdate the rename — the name
      // itself is the confirmation (a member the snapshot no longer
      // carries was removed; `undefined === null` is false, so a missing
      // member never confirms).
      return (
        durable.members.find((m) => m.user_id === payload.userId)?.display_name ===
        payload.displayName
      );
    }
    case 'access-changed':
      return (
        (durable.access[accessKey(payload.boardId, payload.userId)] ?? null) === payload.access
      );
    case 'team-created':
      return durable.teams.some((team) => team.id === payload.teamId);
    case 'team-deleted':
      return !durable.teams.some((team) => team.id === payload.teamId);
    case 'team-member': {
      const team = durable.teams.find((entry) => entry.id === payload.teamId);
      if (!team) return payload.role === null;
      const member = team.members.find((entry) => entry.user_id === payload.userId);
      return payload.role === null ? !member : member?.role === payload.role;
    }
    case 'team-access': {
      const grant = (durable.teamAccess[payload.boardId] ?? []).find(
        (entry) => entry.teamId === payload.teamId,
      );
      return (grant?.access ?? null) === payload.access;
    }
    case 'ws-policy-changed':
      return (
        (payload.boardCreation === undefined ||
          durable.workspace.board_creation === payload.boardCreation) &&
        (payload.inviteDomains === undefined ||
          JSON.stringify(durable.workspace.invite_domains) ===
            JSON.stringify(payload.inviteDomains))
      );
    case 'board-revived':
      return durable.boards.some((b) => b.id === payload.boardId);
    case 'tag-changed': {
      const tag = durable.tags.find((t) => t.id === payload.tagId);
      return !!tag && tag.name === payload.name && tag.description === payload.description;
    }
    default:
      return false;
  }
}

// ── workspace detail merge (members page + board settings drawer) ─────────

/** Merge two keyed row lists: server rows first, guarded locals appended,
 *  identity-stable, snapshot-isolated (rows entering the view are copies
 *  — see sync.ts for why in-place edits poison durable snapshots).
 *  `guardKeyOf` maps a row to its GUARD key when the two differ (the
 *  entity-keyed guards, #134): identity dedupes on the row key, the
 *  keep set is consulted on the guard key. */
export function keyedMerge<T extends Record<string, unknown>>(
  local: T[],
  server: T[],
  keep: ReadonlySet<string>,
  keyOf: (row: T) => string,
  guardKeyOf: (row: T) => string = keyOf,
): T[] {
  const kept = local.filter((row) => keep.has(guardKeyOf(row)));
  const keptIds = new Set(kept.map(keyOf));
  const prev = new Map(local.map((row) => [keyOf(row), row]));
  return [
    ...server
      .filter((row) => !keptIds.has(keyOf(row)))
      .map((row) => {
        const old = prev.get(keyOf(row));
        return old && JSON.stringify(old) === JSON.stringify(row) ? old : { ...row };
      }),
    ...kept,
  ];
}

/** Fold a durable workspace snapshot into the view: keyed rows keep their
 *  identity when unchanged (no churn), guarded entities hold their
 *  provisional state until the echo retires them, and the collections keep
 *  their sort order (members/invites by joined-at, boards by name). */
export function mergeWorkspaceDetail(
  draft: WorkspaceDetail,
  snapshot: WorkspaceDetail,
  keep: ReadonlySet<string>,
): void {
  const members = keyedMerge(draft.members, snapshot.members, keep, (m) => m.user_id).sort(
    (a, b) => +new Date(a.created_at) - +new Date(b.created_at),
  );
  const invites = keyedMerge(draft.invites, snapshot.invites, keep, (i) => i.id).sort(
    (a, b) => +new Date(a.created_at) - +new Date(b.created_at),
  );
  const boards = keyedMerge(draft.boards, snapshot.boards, keep, (b) => b.id).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const access: Record<string, 'edit' | 'view'> = {};
  for (const [key, value] of Object.entries(snapshot.access)) {
    access[key] = value;
  }
  for (const key of keep) {
    // Only the access composite (`${boardId}:${userId}`) means something
    // here; the entity-keyed guards (`tag:`, `team:`, `team-access:`)
    // that ride the same keep set never name an access row.
    if (!key.includes(':') || key.startsWith('tag:') || key.startsWith('team')) continue;
    if (draft.access[key] !== undefined) access[key] = draft.access[key];
    else delete access[key];
  }
  // Tags: the workspace's shared vocabulary (keyed by id; rarely
  // changes). The guards mint entity keys (#134 slice 3) — the keep set
  // is consulted on `tag:<id>`, the dedupe on the row id.
  const wsTags = keyedMerge(
    draft.tags,
    snapshot.tags,
    keep,
    (t) => t.id,
    (t) => tagGuard(t.id),
  ).sort((a, b) => a.name.localeCompare(b.name));
  if (draft.workspace.id === snapshot.workspace.id) {
    if (draft.workspace.name !== snapshot.workspace.name) {
      draft.workspace = { ...draft.workspace, name: snapshot.workspace.name };
    }
    if (
      JSON.stringify(draft.workspace.invite_domains) !==
      JSON.stringify(snapshot.workspace.invite_domains)
    ) {
      draft.workspace = { ...draft.workspace, invite_domains: snapshot.workspace.invite_domains };
    }
    if (draft.workspace.board_creation !== snapshot.workspace.board_creation) {
      draft.workspace = { ...draft.workspace, board_creation: snapshot.workspace.board_creation };
    }
  } else {
    draft.workspace = snapshot.workspace;
  }
  draft.myRole = keep.has(ME_ENTITY) ? draft.myRole : snapshot.myRole;
  draft.members = members;
  draft.invites = invites;
  draft.boards = boards;
  draft.access = access;
  draft.tags = wsTags;
  // Teams: keyed by id; the durable snapshot wins (no relay ops for teams
  // yet — realtime is fast enough for the management surface).
  const teams = keyedMerge(draft.teams, snapshot.teams, keep, (t) => t.id).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const teamAccess: Record<string, { teamId: string; access: 'edit' | 'view' }[]> = {};
  for (const [key, value] of Object.entries(snapshot.teamAccess)) {
    teamAccess[key] = value.slice();
  }
  draft.teams = teams;
  draft.deactivatedTeams = snapshot.deactivatedTeams.slice();
  draft.retiredBoards = snapshot.retiredBoards.slice();
  draft.teamAccess = teamAccess;
}

// ── dashboard engine (BoardsSnapshot) ─────────────────────────────────────

export function guardsForBoardsOp(payload: WorkspaceOpPayload): string[] {
  switch (payload.kind) {
    case 'board-created':
      return [payload.board.id];
    case 'board-deleted':
    case 'board-retired':
      return [payload.boardId];
    default:
      return [];
  }
}

export function tempIdsForBoardsOp(payload: WorkspaceOpPayload): string[] {
  return payload.kind === 'board-created' ? [payload.board.id] : [];
}

export function applyBoardsOp(draft: BoardsSnapshot, payload: WorkspaceOpPayload): void {
  switch (payload.kind) {
    case 'board-created':
      if (!draft.boards.some((b) => b.id === payload.board.id)) {
        // Newest first — the merge's updated_at order.
        draft.boards = [payload.board, ...draft.boards];
      }
      return;
    case 'board-deleted':
    // A retire leaves the live list the same way (#268) — the row is
    // gone from view either way, and the durable stream confirms it.
    case 'board-retired':
      draft.boards = draft.boards.filter((b) => b.id !== payload.boardId);
      return;
    default:
      return;
  }
}

export function echoBoardsOp(durable: BoardsSnapshot, payload: WorkspaceOpPayload): boolean {
  switch (payload.kind) {
    case 'board-created':
      return durable.boards.some((b) => b.client_op === payload.board.client_op);
    case 'board-deleted':
    case 'board-retired':
      return !durable.boards.some((b) => b.id === payload.boardId);
    default:
      return false;
  }
}
