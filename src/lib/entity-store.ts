// The L2 entity store — Phase 1 of docs/architecture/overview.md (ADR-1, ADR-2).
// One reference per thing: a tag's name lives in exactly one place,
// `tags[id]`, and every surface reads it through a selector. A rename is
// one store write; every chip, the tag hub, and the per-tag page
// re-render in the same frame — the canonical test.
//
// Writes come from exactly two places (L2 rule 2): the sync engine's
// merge pass (the `ingest` option normalizes a durable snapshot into
// entities — the L1 decode of Phase 1's snapshot deliveries) and the op
// path's `writeBoardOp` — the typed row event's stand-in until the
// database triggers land (the RFC's envelope shape, #134). Nothing else
// writes the store. Views never write it.
//
// Scope: tags and the `card_tags` join rows (phase 1); cards and lists
// (phase 2's first slice, #134); and the workspace roster — members,
// teams, team memberships and board access (phase 2's third slice,
// #134). Boards and counters join later; the shape below is the
// pattern they follow.
//
// Per-entity cache (ADR-2): every tag row write-throughs to the cache as
// `tag:${id}` — the vocabulary is tiny, stable, and shared by every
// surface, so it earns the cache's global LRU/TTL posture. Join-row
// links stay memory-only for now: no Phase 1 surface reads them before a
// snapshot lands, and caching without a reader is speculation. Cards and
// lists stay memory-only too: they are board-local, change with every
// drag and rename, and no offline surface reads one before its snapshot
// lands — the board's own cache entry (`board:${id}`) carries them.
import { createContext, createStore, useContext } from 'solid-js';

import { cachePut } from './cache';
import { captureSyncIngestMalformed } from './telemetry';
import { cardGuard, listGuard, tagGuard } from './sync';
import type { BoardOpPayload } from './board-ops';
import type { BoardSnapshot, CardView, ListRow } from './boards';
import type { Member, WorkspaceDetail } from './workspaces';

/** A tag row — the workspace's shared vocabulary. Names are the mutable
 * part (a rename keeps every `tag:<uuid>` chip link alive); tags are
 * never deleted (serialized chips would dangle). */
export type TagEntity = {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
};

/** A `card_tags` join row — an entity in its own right (L2 rule 4): a
 * card's chips derive card → links → tags, never embedded names. */
export type CardTagLink = { card_id: string; tag_id: string };

/** A card row, minus the embedded tag chips — the tags derive from the
 * `card_tags` links (`tagsOfCard`), never a second copy on the row (the
 * same rule that moved tag names off event rows). */
export type CardEntity = Omit<CardView, 'tags'>;

/** A list row — immutable shape from the snapshot; renames patch the
 * one row in place. */
export type ListEntity = ListRow;

/** A workspace member row — id-keyed by user id. The role is the
 * mutable part (a role change patches the one row in place). */
export type MemberEntity = Member;

/** A team row — the workspace's grouping layer. Names and descriptions
 * are the mutable part; memberships derive from the links below. */
export type TeamEntity = {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
};

/** A team-membership row — a link with a role (an entity in its own
 * right, L2 rule 4): a team's roster derives team → links → members,
 * never an embedded copy on the team row. */
export type TeamMemberLink = { team_id: string; user_id: string; role: 'admin' | 'member' };

/** A per-user board access override — keyed `${board_id}:${user_id}`
 * (the registry's `accessKey`). An absent row is "no override": the
 * workspace role decides. */
export type BoardAccessEntity = { board_id: string; user_id: string; access: 'edit' | 'view' };

/** A per-team board access grant — keyed `${board_id}:${team_id}`. */
export type TeamAccessEntity = { board_id: string; team_id: string; access: 'edit' | 'view' };

/** What a snapshot can tell us about a tag. The vocabulary snapshot
 * carries the full row; a card's chips carry id + name only. */
export type TagRow = { id: string; name: string; description?: string | null };

/** A partial member row for the merge: the op path patches single
 * fields (a role change carries the id and the role, nothing else);
 * the ingest path carries the full row. Unknown fields keep the
 * existing row's values — a patch never blanks what it doesn't carry. */
export type MemberPatch = { user_id: string } & Partial<Omit<Member, 'user_id'>>;

/** A partial team row, same contract. */
export type TeamPatch = { id: string } & Partial<Omit<TeamEntity, 'id'>>;

type State = {
  /** tag id → row. The one place a tag's name lives. */
  tags: Record<string, TagEntity>;
  /** card id → tag id → join row. */
  cardTags: Record<string, Record<string, CardTagLink>>;
  /** workspace id → tag id → true. An id index, not a copy of the rows;
   * `tagsOfWorkspace` resolves and sorts at read time, so a rename
   * re-sorts without touching the index. */
  workspaceTagIds: Record<string, Record<string, true>>;
  /** card id → row. The one place a card's title, position and stats
   * live (#134 phase 2). */
  cards: Record<string, CardEntity>;
  /** list id → row. */
  lists: Record<string, ListEntity>;
  /** list id → card id → true. The membership index; `cardsOfList`
   * resolves and sorts at read time, so a drag re-sorts without
   * touching the index. */
  listCardIds: Record<string, Record<string, true>>;
  /** board id → list id → true. Same id-index shape. */
  boardListIds: Record<string, Record<string, true>>;
  /** member user id → row. The one place a member's role and profile
   * live (#134 phase 2, slice 3). */
  members: Record<string, MemberEntity>;
  /** workspace id → member user id → true. */
  workspaceMemberIds: Record<string, Record<string, true>>;
  /** team id → row. */
  teams: Record<string, TeamEntity>;
  /** workspace id → team id → true. */
  workspaceTeamIds: Record<string, Record<string, true>>;
  /** team id → member user id → membership link. */
  teamMembers: Record<string, Record<string, TeamMemberLink>>;
  /** `${boardId}:${userId}` → access override row. */
  boardAccess: Record<string, BoardAccessEntity>;
  /** workspace id → access key → true (the rebuild's scope). */
  workspaceAccessIds: Record<string, Record<string, true>>;
  /** `${boardId}:${teamId}` → team access grant row. */
  teamAccess: Record<string, TeamAccessEntity>;
  /** workspace id → team access key → true (the rebuild's scope). */
  workspaceTeamAccessIds: Record<string, Record<string, true>>;
};

/** Cache key for a tag row (ADR-2's `type:id` keys). */
const tagKey = (id: string) => `tag:${id}`;

export type EntityStore = {
  // ── writes (L1 decode / L3 merge paths only — never a view) ─────────
  /** Upsert tag rows for one workspace. Partial rows (id + name) fill
   * gaps in what richer snapshots delivered and never clobber it.
   * `rebuild: true` (a full vocabulary snapshot) re-indexes the
   * workspace's id set — entries that vanished from the snapshot drop
   * out of `tagsOfWorkspace` (the rows stay: another board's cards may
   * still link them). */
  writeTags: (workspaceId: string, rows: TagRow[], options?: { rebuild?: boolean }) => void;
  /** Replace one card's link set (the join rows are keyed by card — a
   * snapshot is authoritative for the cards it carries). */
  writeCardTagLinks: (cardId: string, tagIds: string[]) => void;
  /** The L1 decode of a board op (#134): the relay/author path's typed
   * row event — a card mutation writes the store row the same instant it
   * writes the view, so a face resolving by id shows the optimistic
   * value and a later snapshot under the guard cannot revert it. Only
   * the kinds with a durable target decode here: creates mint TEMP ids
   * the store never carries (the echo's snapshot ingests the durable
   * row), and list/board ops have no reader yet. */
  writeBoardOp: (payload: BoardOpPayload, now: string) => void;
  /** Upsert member rows for one workspace. Partial rows patch single
   * fields (a role change carries id + role) and never blank what they
   * don't carry. `rebuild: true` (a full workspace detail) re-indexes
   * the workspace's id set. */
  writeMembers: (workspaceId: string, rows: MemberPatch[], options?: { rebuild?: boolean }) => void;
  /** Remove a member row and everything that hangs off it: the
   * workspace index entry and every access override the member held
   * (the draft merge filters those from the view; the store must too,
   * or a later read would resurrect a removed member's grants). */
  removeMember: (userId: string) => void;
  /** Upsert team rows for one workspace (partial rows, same contract
   * as writeMembers). `rebuild: true` re-indexes the workspace. */
  writeTeams: (workspaceId: string, rows: TeamPatch[], options?: { rebuild?: boolean }) => void;
  /** Remove a team row and everything that hangs off it: the workspace
   * index entry, the team's membership links, and the team's board
   * access grants. */
  removeTeam: (teamId: string) => void;
  /** Replace one team's membership link set (`rebuild`, the ingest
   * path) or upsert into it (the op path). */
  writeTeamMembers: (
    teamId: string,
    rows: Array<{ user_id: string; role: 'admin' | 'member' }>,
    options?: { rebuild?: boolean },
  ) => void;
  /** Patch one membership link: role upsert, `null` removes. */
  writeTeamMember: (teamId: string, userId: string, role: 'admin' | 'member' | null) => void;
  /** Upsert per-user access override rows for one workspace. `rebuild`
   * (a full workspace detail) re-indexes — overrides the snapshot no
   * longer carries drop out. */
  writeBoardAccess: (
    workspaceId: string,
    rows: BoardAccessEntity[],
    options?: { rebuild?: boolean },
  ) => void;
  /** Upsert per-team access grant rows for one workspace (same
   * contract as writeBoardAccess). */
  writeTeamAccess: (
    workspaceId: string,
    rows: TeamAccessEntity[],
    options?: { rebuild?: boolean },
  ) => void;
  /** Drop every entity — the sign-out / account-switch path; the store
   * is user-scoped exactly like the cache (L2 rule 6). */
  clear: () => void;

  // ── selectors (the only way views see data) ─────────────────────────
  tagById: (id: string) => TagEntity | undefined;
  /** The card's tags, name-sorted. Derived card → links → tags. */
  tagsOfCard: (cardId: string) => TagEntity[];
  /** The workspace's vocabulary, name-sorted. */
  tagsOfWorkspace: (workspaceId: string) => TagEntity[];
  /** The card's durable row. Undefined for a provisional (temp-id) row —
   * the view's optimistic machinery owns those until the echo. */
  cardById: (id: string) => CardEntity | undefined;
  /** The list's cards, position-sorted (the view merge's own order,
   * `sortBoardDraft`). Resolved cards stay — the view filters them, the
   * store keeps the rows (a resolved card is hidden, not gone, 0059). */
  cardsOfList: (listId: string) => CardEntity[];
  /** The member's durable row. */
  memberById: (id: string) => MemberEntity | undefined;
  /** The workspace's roster, joined-at ascending (the detail merge's
   * own order). */
  membersOfWorkspace: (workspaceId: string) => MemberEntity[];
  /** The team's durable row. */
  teamById: (id: string) => TeamEntity | undefined;
  /** The workspace's teams, name-sorted. */
  teamsOfWorkspace: (workspaceId: string) => TeamEntity[];
  /** The team's membership links (insertion order — the server's). */
  teamMembersOf: (teamId: string) => TeamMemberLink[];
  /** The board access override for one user on one board, or undefined
   * when no override exists (the workspace role decides). */
  accessOverrideFor: (boardId: string, userId: string) => BoardAccessEntity | undefined;
  /** The team access grants on one board. A scan over the grant rows —
   * the composite key starts with the board id; no reader needs faster
   * yet (the drawer switch indexes it if one does). */
  teamAccessForBoard: (boardId: string) => TeamAccessEntity[];

  // ── snapshot normalizers (the engine's `ingest` glue) ───────────────
  /** A durable board snapshot: the cards' chips carry the tags they
   * link, and the chips ARE the join rows — ingest entities + links.
   * Lists and cards normalize into the store too (#134). `keep` is the
   * engine's in-flight guard set (#243): a guarded row is NEWER than
   * this snapshot's — the op already wrote the store, and the snapshot's
   * read predates that write. */
  ingestBoardSnapshot: (snapshot: BoardSnapshot, keep?: ReadonlySet<string>) => void;
  /** A durable workspace detail: the full tag vocabulary, re-indexed.
   *  `keep` is the engine's in-flight guard set (#243): a relayed rename
   *  the snapshot's read predates must not revert the store — a guarded
   *  row keeps the value the op already wrote. */
  ingestWorkspaceDetail: (detail: WorkspaceDetail, keep?: ReadonlySet<string>) => void;
};

export function createEntityStore(): EntityStore {
  const [state, setState] = createStore<State>({
    tags: {},
    cardTags: {},
    workspaceTagIds: {},
    cards: {},
    lists: {},
    listCardIds: {},
    boardListIds: {},
    members: {},
    workspaceMemberIds: {},
    teams: {},
    workspaceTeamIds: {},
    teamMembers: {},
    boardAccess: {},
    workspaceAccessIds: {},
    teamAccess: {},
    workspaceTeamAccessIds: {},
  });

  const writeTags: EntityStore['writeTags'] = (workspaceId, rows, options) => {
    // Merge first (reads before writes): decide the entities that land,
    // keeping unchanged rows' identity stable — a re-ingested snapshot
    // must not churn references for every selector watching it. `changed`
    // carries only the rows that differ: the cache write-through skips
    // unchanged rows, so a poll's re-ingest rewrites nothing.
    const merged: TagEntity[] = [];
    const changed: TagEntity[] = [];
    for (const row of rows) {
      const existing = state.tags[row.id];
      const description = row.description ?? null;
      if (existing) {
        const nextName = row.name;
        const nextDescription = description !== null ? description : existing.description;
        const nextWorkspace = workspaceId || existing.workspace_id;
        if (
          existing.name === nextName &&
          existing.description === nextDescription &&
          existing.workspace_id === nextWorkspace
        ) {
          merged.push(existing);
          continue;
        }
        const next: TagEntity = {
          id: row.id,
          workspace_id: nextWorkspace,
          name: nextName,
          description: nextDescription,
        };
        merged.push(next);
        changed.push(next);
      } else {
        const next: TagEntity = {
          id: row.id,
          workspace_id: workspaceId,
          name: row.name,
          description: description ?? '',
        };
        merged.push(next);
        changed.push(next);
      }
    }
    setState((draft) => {
      for (const entity of merged) draft.tags[entity.id] = entity;
      // The id index is per-workspace; boards without a workspace still
      // deliver tag entities (chips resolve by id) but don't index one.
      if (!workspaceId) return;
      const ids: Record<string, true> = options?.rebuild
        ? {}
        : { ...draft.workspaceTagIds[workspaceId] };
      for (const entity of merged) ids[entity.id] = true;
      draft.workspaceTagIds[workspaceId] = ids;
    });
    // Cache write-through, fire-and-forget (never blocks the write) —
    // and only for rows that actually changed: the poll re-ingests the
    // whole vocabulary every cycle, and rewriting identical rows would
    // churn IndexedDB (and refresh LRU clocks) for nothing.
    for (const entity of changed) cachePut(tagKey(entity.id), entity);
  };

  const writeCardTagLinks: EntityStore['writeCardTagLinks'] = (cardId, tagIds) => {
    setState((draft) => {
      const current = draft.cardTags[cardId];
      const same =
        current !== undefined &&
        Object.keys(current).length === tagIds.length &&
        tagIds.every((tagId) => current[tagId] !== undefined);
      if (same) return; // identity-stable: no write, no churn
      const next: Record<string, CardTagLink> = {};
      for (const tagId of tagIds) next[tagId] = { card_id: cardId, tag_id: tagId };
      draft.cardTags[cardId] = next;
    });
  };

  // ── cards + lists (#134 phase 2) ──────────────────────────────────────
  // The same identity-stable merge writeTags runs: a re-ingested snapshot
  // must not churn references for every selector watching a row, and the
  // write skips rows that did not change. Memory-only rows (no cache
  // write-through — see the header): the board's own cache entry carries
  // them, and no surface reads a card before its board snapshot lands.

  /** Field-for-field equality — the merge's "unchanged" verdict. Lists
   * are flat primitives; cards add the assignees id array (order is the
   * server's, and a re-order IS a change). */
  const sameCard = (a: CardEntity, b: CardEntity) =>
    a.board_id === b.board_id &&
    a.list_id === b.list_id &&
    a.title === b.title &&
    a.description === b.description &&
    a.position === b.position &&
    a.created_by === b.created_by &&
    a.created_at === b.created_at &&
    a.updated_at === b.updated_at &&
    a.client_op === b.client_op &&
    a.number === b.number &&
    a.resolved_at === b.resolved_at &&
    a.resolved_by === b.resolved_by &&
    a.comment_count === b.comment_count &&
    a.last_comment_at === b.last_comment_at &&
    a.priority === b.priority &&
    a.assignees.length === b.assignees.length &&
    a.assignees.every((id, index) => id === b.assignees[index]);

  const sameList = (a: ListEntity, b: ListEntity) =>
    a.board_id === b.board_id &&
    a.name === b.name &&
    a.position === b.position &&
    a.created_at === b.created_at &&
    a.client_op === b.client_op &&
    a.description === b.description &&
    a.deleted_at === b.deleted_at &&
    a.deleted_by === b.deleted_by;

  /** The op decode's patch write: merge one card's changed fields into
   * its row, keeping the row's identity when nothing differs. */
  const patchCard = (id: string, patch: Partial<CardEntity>) => {
    setState((draft) => {
      const existing = draft.cards[id];
      if (!existing) return; // a temp id, or an already-gone row — nothing to patch
      const next: CardEntity = { ...existing, ...patch };
      if (sameCard(existing, next)) return; // identity-stable: no write, no churn
      draft.cards[id] = next;
    });
  };

  // ── members, teams, memberships, access (#134 phase 2, slice 3) ─────
  // The same identity-stable merge the cards run: a re-ingested detail
  // must not churn references for every selector watching a row. These
  // rows are memory-only (no cache write-through, like cards and
  // lists): the workspace detail's own cache entry (`ws-detail:<id>`)
  // carries the roster, and no surface reads a member before its
  // detail snapshot lands. The partial-row merge means the op path can
  // patch a single field (a role change) without the full row.
  const sameMember = (a: MemberEntity, b: MemberEntity) =>
    a.role === b.role &&
    a.display_name === b.display_name &&
    a.username === b.username &&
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
    setState((draft) => {
      for (const row of rows) {
        const existing = draft.members[row.user_id];
        const next: MemberEntity = existing
          ? { ...existing, ...row }
          : {
              user_id: row.user_id,
              role: row.role ?? 'member',
              display_name: row.display_name ?? null,
              username: row.username ?? null,
              email: row.email ?? null,
              avatar_url: row.avatar_url ?? null,
              created_at: row.created_at ?? '',
            };
        ids.push(row.user_id);
        if (existing && sameMember(existing, next)) continue; // identity-stable: no churn
        draft.members[row.user_id] = next;
      }
      indexUnder(draft.workspaceMemberIds, workspaceId, ids, options?.rebuild);
    });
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
  };

  const writeTeams: EntityStore['writeTeams'] = (workspaceId, rows, options) => {
    const ids: string[] = [];
    setState((draft) => {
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
      }
      indexUnder(draft.workspaceTeamIds, workspaceId, ids, options?.rebuild);
    });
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
  };

  const writeTeamMembers: EntityStore['writeTeamMembers'] = (teamId, rows, options) => {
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
    });
  };

  const writeTeamMember: EntityStore['writeTeamMember'] = (teamId, userId, role) => {
    setState((draft) => {
      const current = draft.teamMembers[teamId];
      if (role === null) {
        if (current?.[userId] === undefined) return;
        const next = { ...current };
        delete next[userId];
        draft.teamMembers[teamId] = next;
        return;
      }
      const next = { ...current, [userId]: { team_id: teamId, user_id: userId, role } };
      if (current?.[userId]?.role === role) return; // identity-stable
      draft.teamMembers[teamId] = next;
    });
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

  const writeBoardOp: EntityStore['writeBoardOp'] = (payload, now) => {
    // Reads before writes: every branch resolves its target row first, so
    // a guarded snapshot that lands mid-flight can never interleave.
    switch (payload.kind) {
      case 'update-card': {
        const existing = state.cards[payload.cardId];
        if (!existing) return; // provisional target — the echo's snapshot ingests it
        const patch: Partial<CardEntity> = { updated_at: now };
        if (payload.title !== undefined) patch.title = payload.title;
        if (payload.description !== undefined) patch.description = payload.description;
        if (payload.priority !== undefined) patch.priority = payload.priority;
        if (payload.assignees !== undefined) patch.assignees = payload.assignees;
        patchCard(payload.cardId, patch);
        // The tags payload REPLACES the link set — the same authority a
        // snapshot's chips carry. The embedded names ride along as
        // vocabulary rows (id-keyed, so a rename later lands on the same
        // row); unknown tags index under no workspace (the chip still
        // resolves — workspace rows arrive with the vocabulary snapshot).
        if (payload.tags !== undefined) {
          writeTags(
            '',
            payload.tags.map((tag) => ({ id: tag.id, name: tag.name })),
          );
          writeCardTagLinks(
            payload.cardId,
            payload.tags.map((tag) => tag.id),
          );
        }
        return;
      }
      case 'move-card': {
        const existing = state.cards[payload.cardId];
        if (!existing) return;
        patchCard(payload.cardId, {
          list_id: payload.listId,
          position: payload.position,
          updated_at: now,
        });
        // The membership index follows the row — the drag's destination
        // list re-sorts at read time (`cardsOfList`), no rebuild needed.
        setState((draft) => {
          const index = draft.listCardIds[existing.list_id];
          if (index !== undefined) delete index[payload.cardId];
          const target = draft.listCardIds[payload.listId];
          if (target !== undefined) target[payload.cardId] = true;
        });
        return;
      }
      case 'resolve-card': {
        patchCard(payload.cardId, {
          resolved_at: payload.resolved ? payload.at : null,
          resolved_by: payload.resolved ? payload.by : null,
        });
        return;
      }
      case 'comment-created': {
        const existing = state.cards[payload.cardId];
        if (!existing) return;
        patchCard(payload.cardId, {
          comment_count: (existing.comment_count ?? 0) + 1,
          last_comment_at: payload.createdAt,
        });
        return;
      }
      default:
        // create-card / create-list mint temp ids the store never
        // carries; update-list and the board kinds have no reader yet —
        // the echo's snapshot re-ingests them.
        return;
    }
  };

  const clear: EntityStore['clear'] = () => {
    setState((draft) => {
      draft.tags = {};
      draft.cardTags = {};
      draft.workspaceTagIds = {};
      draft.cards = {};
      draft.lists = {};
      draft.listCardIds = {};
      draft.boardListIds = {};
      draft.members = {};
      draft.workspaceMemberIds = {};
      draft.teams = {};
      draft.workspaceTeamIds = {};
      draft.teamMembers = {};
      draft.boardAccess = {};
      draft.workspaceAccessIds = {};
      draft.teamAccess = {};
      draft.workspaceTeamAccessIds = {};
    });
  };

  const tagById: EntityStore['tagById'] = (id) => state.tags[id];

  const tagsOfCard: EntityStore['tagsOfCard'] = (cardId) => {
    const links = state.cardTags[cardId];
    if (!links) return [];
    const out: TagEntity[] = [];
    for (const tagId of Object.keys(links)) {
      const tag = state.tags[tagId];
      if (tag) out.push(tag);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };

  const tagsOfWorkspace: EntityStore['tagsOfWorkspace'] = (workspaceId) => {
    const ids = state.workspaceTagIds[workspaceId];
    if (!ids) return [];
    const out: TagEntity[] = [];
    for (const id of Object.keys(ids)) {
      const tag = state.tags[id];
      if (tag) out.push(tag);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };

  const cardById: EntityStore['cardById'] = (id) => state.cards[id];

  const cardsOfList: EntityStore['cardsOfList'] = (listId) => {
    const ids = state.listCardIds[listId];
    if (!ids) return [];
    const out: CardEntity[] = [];
    for (const id of Object.keys(ids)) {
      const card = state.cards[id];
      if (card) out.push(card);
    }
    // The view merge's own order (sortBoardDraft): position, ascending.
    return out.sort((a, b) => a.position - b.position);
  };

  const memberById: EntityStore['memberById'] = (id) => state.members[id];

  const membersOfWorkspace: EntityStore['membersOfWorkspace'] = (workspaceId) => {
    const ids = state.workspaceMemberIds[workspaceId];
    if (!ids) return [];
    const out: MemberEntity[] = [];
    for (const id of Object.keys(ids)) {
      const member = state.members[id];
      if (member) out.push(member);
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

  const ingestBoardSnapshot: EntityStore['ingestBoardSnapshot'] = (snapshot, keep) => {
    // This runs inside the engine's merge effect (sync.ts's
    // applyWithRetire), where a throw is uncaught: it halts the whole
    // reactive system mid-merge — the view never lands and no error
    // reaches a handler (#231; a hydration race once fed this a
    // boardless snapshot, and the throw froze the board silently). So
    // the boundary never throws, whatever the wire handed it:
    //   * denied — the server's EMPTY_BOARD placeholder
    //     (`workspace_id: null`): a legitimate shape; ingests its
    //     zero chips.
    //   * null / no `board` / no `cards` — shapes the server never
    //     sends: skip (a snapshot that lost its board may have lost
    //     what its cards mean too) and report, so a wire or hydration
    //     bug is a query away instead of a halted page.
    if (!snapshot) {
      captureSyncIngestMalformed({ shape: 'null' });
      return;
    }
    if (!snapshot.board) {
      captureSyncIngestMalformed({ shape: 'no_board' });
      return;
    }
    if (!snapshot.cards) {
      captureSyncIngestMalformed({ shape: 'no_cards' });
      return;
    }
    const workspaceId = snapshot.board.workspace_id ?? '';
    const tagRows = new Map<string, TagRow>();
    for (const card of snapshot.cards) {
      for (const tag of card.tags) tagRows.set(tag.id, tag);
      writeCardTagLinks(
        card.id,
        card.tags.map((tag) => tag.id),
      );
    }
    if (tagRows.size > 0) writeTags(workspaceId, [...tagRows.values()]);
    // ── cards + lists (#134 phase 2) ──────────────────────────────────
    // Reads before writes: a guarded row keeps the value the op already
    // wrote (#243) — the snapshot's read may predate it. Guards are
    // entity keys (#134): a card guards `card:<id>`, a list
    // `list:<id>`, a tag `tag:<id>` — the store row the in-flight write
    // owns. Members and the access composite still guard raw (their
    // surfaces' registry ops mint raw ids — the conversion follows each
    // surface's switch). Unknown guarded ids pass through untouched
    // (nothing local to protect). Unchanged rows keep
    // their references (the poll re-ingests the whole board every
    // cycle — churn here would re-run every watching selector).
    const boardId = snapshot.board.id;
    const listRows: ListEntity[] = snapshot.lists.map(
      (row) => (keep?.has(listGuard(row.id)) && state.lists[row.id]) || row,
    );
    const cardRows: CardEntity[] = snapshot.cards.map((card) => {
      const { tags: _chips, ...row } = card;
      return (keep?.has(cardGuard(card.id)) && state.cards[card.id]) || row;
    });
    const mergedLists: ListEntity[] = [];
    for (const row of listRows) {
      const existing = state.lists[row.id];
      mergedLists.push(existing && sameList(existing, row) ? existing : row);
    }
    const mergedCards: CardEntity[] = [];
    for (const row of cardRows) {
      const existing = state.cards[row.id];
      mergedCards.push(existing && sameCard(existing, row) ? existing : row);
    }
    // Rows, then the indexes, in one draft pass: a snapshot is
    // authoritative for the board it carries, so the board's list index
    // and each carried list's card index REBUILD (entries that vanished
    // drop out — a list deleted elsewhere leaves no ghost membership).
    setState((draft) => {
      for (const row of mergedLists) draft.lists[row.id] = row;
      for (const row of mergedCards) draft.cards[row.id] = row;
      if (boardId) {
        const listIds: Record<string, true> = {};
        for (const row of mergedLists) listIds[row.id] = true;
        draft.boardListIds[boardId] = listIds;
      }
      const byList = new Map<string, Record<string, true>>();
      for (const row of mergedLists) byList.set(row.id, {});
      for (const row of mergedCards) {
        const carried = byList.get(row.list_id);
        if (carried) {
          carried[row.id] = true;
          // A card whose list the snapshot did not carry (a partial shape
          // the server does not send, but the boundary never assumes):
          // merge into that list's existing index instead of dropping
          // its members — the merge knows only what it was told.
        } else if (draft.listCardIds[row.list_id]) {
          draft.listCardIds[row.list_id][row.id] = true;
        } else {
          byList.set(row.list_id, { [row.id]: true });
        }
      }
      for (const [listId, ids] of byList) draft.listCardIds[listId] = ids;
    });
  };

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

  return {
    writeTags,
    writeCardTagLinks,
    writeBoardOp,
    writeMembers,
    removeMember,
    writeTeams,
    removeTeam,
    writeTeamMembers,
    writeTeamMember,
    writeBoardAccess,
    writeTeamAccess,
    clear,
    tagById,
    tagsOfCard,
    tagsOfWorkspace,
    cardById,
    cardsOfList,
    memberById,
    membersOfWorkspace,
    teamById,
    teamsOfWorkspace,
    teamMembersOf,
    accessOverrideFor,
    teamAccessForBoard,
    ingestBoardSnapshot,
    ingestWorkspaceDetail,
  };
}

// ── the app-wide instance ──────────────────────────────────────────────

/**
 * The entity store rides Solid context: created once per app on the
 * client, once per request on the server (module state would leak
 * across requests — the store is user-scoped, L2 rule 6). App wraps its
 * tree in `<EntityContext value={…}>`; components read it with
 * `useEntities()`.
 */
export const EntityContext = createContext<EntityStore>();

/** The store for the current tree. Throws when the provider is missing —
 * a view reading selectors outside the app's store is a wiring bug, and
 * a silent empty store would render chips without names. */
export function useEntities(): EntityStore {
  const store = useContext(EntityContext);
  if (!store) throw new Error('EntityContext is missing — wrap the app in <EntityContext value>');
  return store;
}
