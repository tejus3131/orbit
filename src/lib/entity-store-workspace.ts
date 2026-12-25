// The workspace-scoped entity slices of the L2 store (#134) — members,
// teams, team memberships, board access, and board rows — split out of
// `entity-store.ts` (card #137's file-size rule): the core module keeps
// tags, cards and lists; everything keyed by a workspace id lives here.
// A pure move (the #137 pattern): every merge, selector and ingest is
// the code that was inlined in the store factory, operating on the same
// state through the same setter, so ownership and reactivity are
// exactly what they were.
//
// Writes come from exactly two places (L2 rule 2): the sync engine's
// merge pass (the ingests below are the L1 decode of the durable
// workspace detail and the dashboard's board list) and the op paths'
// decodes (`writeWorkspaceOp`). Nothing else writes these slices. Views
// never write them.
import { snapshot } from 'solid-js';

import { cacheDelete, cachePut } from './cache';
import { memberKey, putWorkspaceIndex, teamKey, teamMembersKey } from './entity-cache';
import { captureSyncIngestMalformed } from './telemetry';
import { tagGuard } from './sync';
import type { BoardsSnapshot } from './boards';
import type { WorkspaceOpPayload } from './workspace-ops';
import type {
  BoardAccessEntity,
  BoardEntity,
  EntityStore,
  MemberEntity,
  State,
  TeamAccessEntity,
  TeamEntity,
  TeamMemberLink,
} from './entity-store';

/** The store setter, narrowed to the recipe shape these slices use. */
type SetEntities = (fn: (draft: State) => void) => void;

export type WorkspaceSlices = Pick<
  EntityStore,
  | 'writeMembers'
  | 'removeMember'
  | 'writeTeams'
  | 'removeTeam'
  | 'writeTeamMembers'
  | 'writeTeamMember'
  | 'writeBoardAccess'
  | 'writeTeamAccess'
  | 'writeBoards'
  | 'removeBoard'
  | 'writeWorkspaceOp'
  | 'memberById'
  | 'memberByPersonId'
  | 'personIdOf'
  | 'membersOfWorkspace'
  | 'teamById'
  | 'teamsOfWorkspace'
  | 'teamMembersOf'
  | 'accessOverrideFor'
  | 'teamAccessForBoard'
  | 'boardById'
  | 'boardsOfWorkspace'
  | 'ingestWorkspaceDetail'
  | 'ingestBoardsSnapshot'
>;

export function createWorkspaceSlices(context: {
  state: State;
  setState: SetEntities;
  writeTags: EntityStore['writeTags'];
}): WorkspaceSlices {
  const { state, setState, writeTags } = context;

  // ── members, teams, memberships, access (#134 phase 2, slice 3) ─────
  // The same identity-stable merge the cards run: a re-ingested detail
  // must not churn references for every selector watching a row. Changed
  // rows write through to the cache (#135) as `member:${id}` /
  // `team:${id}`, and the workspace id indexes ride along (`ws-members:`
  // etc. — ids only). The partial-row merge means the op path can
  // patch a single field (a role change) without the full row.
  const sameMember = (a: MemberEntity, b: MemberEntity) =>
    a.role === b.role &&
    a.person_id === b.person_id &&
    a.display_name === b.display_name &&
    a.email === b.email &&
    a.avatar_url === b.avatar_url &&
    a.created_at === b.created_at;

  const sameTeam = (a: TeamEntity, b: TeamEntity) =>
    a.workspace_id === b.workspace_id && a.name === b.name && a.description === b.description;

  /** Index an entity id under its workspace id set, replacing the set
   * on rebuild (the snapshot is authoritative for the workspace). */
  const indexUnder = (
    index: Record<string, Record<string, true>>,
    workspaceId: string,
    ids: string[],
    rebuild?: boolean,
  ) => {
    if (!workspaceId) return;
    const set: Record<string, true> = rebuild ? {} : { ...index[workspaceId] };
    for (const id of ids) set[id] = true;
    index[workspaceId] = set;
  };

  const writeMembers: EntityStore['writeMembers'] = (workspaceId, rows, options) => {
    const ids: string[] = [];
    const changed: MemberEntity[] = [];
    let priorIds: string[] = [];
    setState((draft) => {
      priorIds = Object.keys(snapshot(draft.workspaceMemberIds[workspaceId]) ?? {});
      for (const row of rows) {
        const existing = draft.members[row.user_id];
        const next: MemberEntity = existing
          ? { ...existing, ...row }
          : {
              user_id: row.user_id,
              person_id: row.person_id ?? '',
              role: row.role ?? 'member',
              display_name: row.display_name ?? null,
              email: row.email ?? null,
              avatar_url: row.avatar_url ?? null,
              created_at: row.created_at ?? '',
            };
        ids.push(row.user_id);
        if (next.person_id) {
          draft.personAccounts[next.person_id] = next.user_id;
          draft.workspacePeople[workspaceId] ??= {};
          draft.workspacePeople[workspaceId][next.user_id] = next.person_id;
        }
        if (existing && sameMember(existing, next)) continue; // identity-stable: no churn
        draft.members[row.user_id] = next;
        changed.push(next);
      }
      indexUnder(draft.workspaceMemberIds, workspaceId, ids, options?.rebuild);
    });
    // Write-through mirrors the merge: only what changed, exactly as it
    // landed (a guarded patch's value, never the snapshot's older read).
    for (const member of changed) cachePut(memberKey(member.user_id), member);
    putWorkspaceIndex('members', workspaceId, priorIds, ids, options?.rebuild);
  };

  const removeMember: EntityStore['removeMember'] = (userId) => {
    setState((draft) => {
      delete draft.members[userId];
      for (const ids of Object.values(draft.workspaceMemberIds)) delete ids[userId];
      // Every override the member held goes with them — a suffix match
      // on the composite key (`${board}:${user}`); the workspace id is
      // not known here, so the index entries drop by the same match.
      for (const key of Object.keys(draft.boardAccess)) {
        if (!key.endsWith(`:${userId}`)) continue;
        delete draft.boardAccess[key];
        for (const ids of Object.values(draft.workspaceAccessIds)) delete ids[key];
      }
    });
    // The durable merge invalidates what it supersedes: the cached row
    // goes with the store row, or a later cold paint resurrects them.
    cacheDelete(memberKey(userId));
  };

  const writeTeams: EntityStore['writeTeams'] = (workspaceId, rows, options) => {
    const ids: string[] = [];
    const changed: TeamEntity[] = [];
    let priorIds: string[] = [];
    setState((draft) => {
      priorIds = Object.keys(snapshot(draft.workspaceTeamIds[workspaceId]) ?? {});
      for (const row of rows) {
        const existing = draft.teams[row.id];
        const next: TeamEntity = existing
          ? { ...existing, ...row }
          : {
              id: row.id,
              workspace_id: workspaceId,
              name: row.name ?? '',
              description: row.description ?? '',
            };
        ids.push(row.id);
        if (existing && sameTeam(existing, next)) continue; // identity-stable
        draft.teams[row.id] = next;
        changed.push(next);
      }
      indexUnder(draft.workspaceTeamIds, workspaceId, ids, options?.rebuild);
    });
    for (const team of changed) cachePut(teamKey(team.id), team);
    putWorkspaceIndex('teams', workspaceId, priorIds, ids, options?.rebuild);
  };

  const removeTeam: EntityStore['removeTeam'] = (teamId) => {
    setState((draft) => {
      delete draft.teams[teamId];
      for (const ids of Object.values(draft.workspaceTeamIds)) delete ids[teamId];
      delete draft.teamMembers[teamId];
      for (const key of Object.keys(draft.teamAccess)) {
        if (!key.endsWith(`:${teamId}`)) continue;
        delete draft.teamAccess[key];
        for (const ids of Object.values(draft.workspaceTeamAccessIds)) delete ids[key];
      }
    });
    // The durable merge invalidates what it supersedes (#135).
    cacheDelete(teamKey(teamId));
    cacheDelete(teamMembersKey(teamId));
  };

  const writeTeamMembers: EntityStore['writeTeamMembers'] = (teamId, rows, options) => {
    let changed: TeamMemberLink[] | null = null;
    setState((draft) => {
      const current = draft.teamMembers[teamId];
      const next: Record<string, TeamMemberLink> = options?.rebuild ? {} : { ...current };
      for (const row of rows)
        next[row.user_id] = { team_id: teamId, user_id: row.user_id, role: row.role };
      if (
        current !== undefined &&
        Object.keys(current).length === Object.keys(next).length &&
        Object.values(next).every((link) => current[link.user_id]?.role === link.role)
      ) {
        return; // identity-stable: no write, no churn
      }
      draft.teamMembers[teamId] = next;
      changed = Object.values(next);
    });
    // The roster's derivation input rides the cache with the team row.
    if (changed) cachePut(teamMembersKey(teamId), changed);
  };

  const writeTeamMember: EntityStore['writeTeamMember'] = (teamId, userId, role) => {
    let next: Record<string, TeamMemberLink> | null = null;
    setState((draft) => {
      const current = draft.teamMembers[teamId];
      if (role === null) {
        if (current?.[userId] === undefined) return;
        const withoutUser = { ...current };
        delete withoutUser[userId];
        draft.teamMembers[teamId] = withoutUser;
        next = withoutUser;
        return;
      }
      const withUser = { ...current, [userId]: { team_id: teamId, user_id: userId, role } };
      if (current?.[userId]?.role === role) return; // identity-stable
      draft.teamMembers[teamId] = withUser;
      next = withUser;
    });
    if (next) cachePut(teamMembersKey(teamId), Object.values(next));
  };

  /** Access rows: the same rebuild-scoped upsert for both the per-user
   *  overrides and the per-team grants. Unlike tags, a dropped access
   *  row's key is globally unique (board:user / board:team) — no other
   *  surface links it — so a rebuild DELETES the rows the snapshot no
   *  longer carries (a stale grant must never answer a read). */
  const writeBoardAccess: EntityStore['writeBoardAccess'] = (workspaceId, rows, options) => {
    setState((draft) => {
      const prior = options?.rebuild
        ? Object.keys(draft.workspaceAccessIds[workspaceId] ?? {})
        : [];
      const keys: string[] = [];
      for (const row of rows) {
        const key = `${row.board_id}:${row.user_id}`;
        keys.push(key);
        if (draft.boardAccess[key]?.access === row.access) continue; // identity-stable
        draft.boardAccess[key] = row;
      }
      for (const key of prior) {
        if (!keys.includes(key)) delete draft.boardAccess[key];
      }
      indexUnder(draft.workspaceAccessIds, workspaceId, keys, options?.rebuild);
    });
  };

  const writeTeamAccess: EntityStore['writeTeamAccess'] = (workspaceId, rows, options) => {
    setState((draft) => {
      const prior = options?.rebuild
        ? Object.keys(draft.workspaceTeamAccessIds[workspaceId] ?? {})
        : [];
      const keys: string[] = [];
      for (const row of rows) {
        const key = `${row.board_id}:${row.team_id}`;
        keys.push(key);
        if (draft.teamAccess[key]?.access === row.access) continue; // identity-stable
        draft.teamAccess[key] = row;
      }
      for (const key of prior) {
        if (!keys.includes(key)) delete draft.teamAccess[key];
      }
      indexUnder(draft.workspaceTeamAccessIds, workspaceId, keys, options?.rebuild);
    });
  };

  // ── boards (#134 phase 2, fourth slice) ─────────────────────────────
  // The same identity-stable merge every entity runs. Rows are memory-
  // only (no cache write-through, like cards and lists): the dashboard's
  // cache entry (`boards`) carries the list, and no surface reads a
  // board before its snapshot lands. The dashboard's snapshot spans the
  // viewer's workspaces, so rows carry their own workspace id and the
  // rebuild recomputes EVERY index from the rows (RLS-filtered
  // authority for all of them — a board that vanished drops out).
  const sameBoard = (a: BoardEntity, b: BoardEntity) =>
    a.name === b.name &&
    a.description === b.description &&
    a.created_by === b.created_by &&
    a.workspace_id === b.workspace_id &&
    a.created_at === b.created_at &&
    a.updated_at === b.updated_at &&
    a.client_op === b.client_op &&
    a.access_delegation === b.access_delegation &&
    a.retired_at === b.retired_at &&
    a.retired_by === b.retired_by;

  const writeBoards: EntityStore['writeBoards'] = (rows, options) => {
    setState((draft) => {
      const merged: BoardEntity[] = [];
      for (const row of rows) {
        const existing = draft.boards[row.id];
        if (existing && sameBoard(existing, row)) {
          merged.push(existing); // identity-stable: no churn
          continue;
        }
        merged.push(row);
        draft.boards[row.id] = row;
      }
      if (!options?.rebuild) {
        // Upsert: index each row under its workspace, keep the rest.
        for (const row of merged) {
          if (!row.workspace_id) continue;
          const ids = draft.workspaceBoardIds[row.workspace_id] ?? {};
          ids[row.id] = true;
          draft.workspaceBoardIds[row.workspace_id] = ids;
        }
        return;
      }
      // Rebuild (the read-prior-before-rebuild order writeBoardAccess
      // runs): the snapshot is authoritative for every workspace it
      // spans — a board it no longer carries (retired, deleted, access
      // lost) must never answer a read. Unlike a tag row, nothing links
      // a board row, so the dropped rows delete outright.
      const prior = Object.keys(draft.boards);
      draft.workspaceBoardIds = {};
      for (const row of merged) {
        if (!row.workspace_id) continue;
        const ids = draft.workspaceBoardIds[row.workspace_id] ?? {};
        ids[row.id] = true;
        draft.workspaceBoardIds[row.workspace_id] = ids;
      }
      for (const id of prior) {
        if (!merged.some((row) => row.id === id)) delete draft.boards[id];
      }
    });
  };

  const removeBoard: EntityStore['removeBoard'] = (boardId) => {
    setState((draft) => {
      delete draft.boards[boardId];
      for (const ids of Object.values(draft.workspaceBoardIds)) delete ids[boardId];
    });
  };

  const writeWorkspaceOp: EntityStore['writeWorkspaceOp'] = (payload) => {
    switch (payload.kind) {
      case 'board-deleted':
      case 'board-retired':
        // The view's optimistic removal mirrors here (the same instant,
        // #134): the dashboard reads the store, so a ghost row must not
        // outlive the op that removed it. A retired board's live row is
        // gone either way (#268) — a revive re-ingests from a snapshot.
        removeBoard(payload.boardId);
        return;
      default:
        // board-created mints a TEMP id the store never carries (the
        // echo's snapshot ingests the durable row); the policy kinds
        // have no board-row reader.
        return;
    }
  };

  // ── selectors (the only way views see data) ─────────────────────────
  const memberById: EntityStore['memberById'] = (id) => state.members[id];

  const memberByPersonId: EntityStore['memberByPersonId'] = (personId) => {
    const userId = state.personAccounts[personId];
    return userId ? state.members[userId] : undefined;
  };

  const personIdOf: EntityStore['personIdOf'] = (workspaceId, userId) =>
    state.workspacePeople[workspaceId]?.[userId] ?? null;

  const membersOfWorkspace: EntityStore['membersOfWorkspace'] = (workspaceId) => {
    const ids = state.workspaceMemberIds[workspaceId];
    if (!ids) return [];
    const out: MemberEntity[] = [];
    for (const id of Object.keys(ids)) {
      const member = state.members[id];
      if (!member) continue;
      // The row is shared across workspaces; its person team is not.
      const personId = state.workspacePeople[workspaceId]?.[id];
      out.push(
        personId && personId !== member.person_id ? { ...member, person_id: personId } : member,
      );
    }
    // The detail merge's own order: joined-at, ascending.
    return out.sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at));
  };

  const teamById: EntityStore['teamById'] = (id) => state.teams[id];

  const teamsOfWorkspace: EntityStore['teamsOfWorkspace'] = (workspaceId) => {
    const ids = state.workspaceTeamIds[workspaceId];
    if (!ids) return [];
    const out: TeamEntity[] = [];
    for (const id of Object.keys(ids)) {
      const team = state.teams[id];
      if (team) out.push(team);
    }
    // The detail merge's own order: name, ascending.
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };

  const teamMembersOf: EntityStore['teamMembersOf'] = (teamId) => {
    const links = state.teamMembers[teamId];
    if (!links) return [];
    return Object.values(links); // insertion order — the server's
  };

  const accessOverrideFor: EntityStore['accessOverrideFor'] = (boardId, userId) =>
    state.boardAccess[`${boardId}:${userId}`];

  const teamAccessForBoard: EntityStore['teamAccessForBoard'] = (boardId) => {
    const prefix = `${boardId}:`;
    const out: TeamAccessEntity[] = [];
    for (const [key, row] of Object.entries(state.teamAccess)) {
      if (key.startsWith(prefix)) out.push(row);
    }
    return out;
  };

  const boardById: EntityStore['boardById'] = (id) => state.boards[id];

  const boardsOfWorkspace: EntityStore['boardsOfWorkspace'] = (workspaceId) => {
    const ids = state.workspaceBoardIds[workspaceId];
    if (!ids) return [];
    const out: BoardEntity[] = [];
    for (const id of Object.keys(ids)) {
      const board = state.boards[id];
      if (board) out.push(board);
    }
    // The dashboard merge's own order: newest activity on top.
    return out.sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at));
  };

  // ── snapshot normalizers (the engine's `ingest` glue) ───────────────
  const ingestWorkspaceDetail: EntityStore['ingestWorkspaceDetail'] = (detail, keep) => {
    if (!detail.workspace.id) return;
    // A guarded id stands in for its local row (#243): the snapshot's read
    // may have started before the op's write landed, and its stale name
    // must never clobber what the relay already wrote. Unknown guarded
    // ids pass through untouched (nothing local to protect). Tags guard
    // under their entity key (`tag:<id>`, #134 slice 3) — the pages that
    // mint `tag-changed` read the store's tag rows.
    const rows = keep
      ? detail.tags.map((row) => (keep.has(tagGuard(row.id)) && state.tags[row.id]) || row)
      : detail.tags;
    writeTags(detail.workspace.id, rows, { rebuild: true });
    // ── members, teams, memberships, access (#134 slice 3) ─────────────
    // The detail is authoritative for the workspace it carries: every
    // index rebuilds (entries that vanished drop out). A guarded row
    // keeps its local value; the guard keys are the registry's
    // (guardsForDetailOp): members and the access composite are still
    // RAW ids (their surface switch holds the conversion — the
    // members-page ops mint raw), teams and memberships already mint
    // `team:`-prefixed keys, and tag keys arrive entity-keyed.
    const wsId = detail.workspace.id;
    writeMembers(
      wsId,
      keep
        ? detail.members.map((m) => (keep.has(m.user_id) && state.members[m.user_id]) || m)
        : detail.members,
      { rebuild: true },
    );
    // Teams the detail no longer carries lost everything that hangs off
    // them (the removeTeam op path drops the same): their membership
    // links are meaningless without the row. The prior id set is read
    // before writeTeams rebuilds the index — the rebuild erases it.
    const priorTeamIds = Object.keys(state.workspaceTeamIds[wsId] ?? {});
    writeTeams(
      wsId,
      keep
        ? detail.teams.map((team) => (keep.has(`team:${team.id}`) && state.teams[team.id]) || team)
        : detail.teams,
      { rebuild: true },
    );
    for (const team of detail.teams) {
      writeTeamMembers(
        team.id,
        keep
          ? team.members.map(
              (m) =>
                (keep.has(`team:${team.id}:${m.user_id}`) &&
                  state.teamMembers[team.id]?.[m.user_id]) ||
                m,
            )
          : team.members,
        { rebuild: true },
      );
    }
    // Teams the detail no longer carries lost everything that hangs off
    // them (the removeTeam op path drops the same): their membership
    // links are meaningless without the row.
    const carriedTeams = new Set(detail.teams.map((team) => team.id));
    setState((draft) => {
      for (const teamId of priorTeamIds) {
        if (!carriedTeams.has(teamId)) delete draft.teamMembers[teamId];
      }
    });
    // The durable merge invalidates what it supersedes (#135): a team
    // the detail dropped takes its cached row and link set with it.
    for (const teamId of priorTeamIds) {
      if (!carriedTeams.has(teamId)) {
        cacheDelete(teamKey(teamId));
        cacheDelete(teamMembersKey(teamId));
      }
    }
    writeBoardAccess(
      wsId,
      Object.entries(detail.access).map(([key, access]) => {
        const at = key.lastIndexOf(':');
        const row: BoardAccessEntity = {
          board_id: key.slice(0, at),
          user_id: key.slice(at + 1),
          access,
        };
        // A guarded override keeps its local value (#243).
        return (keep?.has(key) && state.boardAccess[key]) || row;
      }),
      { rebuild: true },
    );
    writeTeamAccess(
      wsId,
      Object.entries(detail.teamAccess).flatMap(([boardId, grants]) =>
        grants.map((grant) => {
          const key = `team-access:${boardId}:${grant.teamId}`;
          const row: TeamAccessEntity = {
            board_id: boardId,
            team_id: grant.teamId,
            access: grant.access,
          };
          return (keep?.has(key) && state.teamAccess[key]) || row;
        }),
      ),
      { rebuild: true },
    );
  };

  const ingestBoardsSnapshot: EntityStore['ingestBoardsSnapshot'] = (snapshot, keep) => {
    // The boundary never throws (L2 rule 8): the shapes the server never
    // sends skip the write and report.
    if (!snapshot) {
      captureSyncIngestMalformed({ shape: 'null' });
      return;
    }
    if (!snapshot.boards) {
      captureSyncIngestMalformed({ shape: 'no_boards' });
      return;
    }
    // A guarded id stands in for its local row (#243) — board ops guard
    // RAW ids (the registry's guardsForBoardsOp), like members today.
    // A guarded id with no local row passes through untouched (the
    // view's keyedMerge re-adds a removed row the same way — the echo
    // settles both; nothing local to protect).
    const rows = snapshot.boards.map((row) => (keep?.has(row.id) && state.boards[row.id]) || row);
    writeBoards(rows, { rebuild: true });
  };

  return {
    writeMembers,
    removeMember,
    writeTeams,
    removeTeam,
    writeTeamMembers,
    writeTeamMember,
    writeBoardAccess,
    writeTeamAccess,
    writeBoards,
    removeBoard,
    writeWorkspaceOp,
    memberById,
    memberByPersonId,
    personIdOf,
    membersOfWorkspace,
    teamById,
    teamsOfWorkspace,
    teamMembersOf,
    accessOverrideFor,
    teamAccessForBoard,
    boardById,
    boardsOfWorkspace,
    ingestWorkspaceDetail,
    ingestBoardsSnapshot,
  };
}
