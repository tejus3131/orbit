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
// (phase 2's first slice, #134); the workspace roster — members, teams,
// team memberships and board access (phase 2's third slice, #134); board
// rows (phase 2's fourth slice, #134); and the ADR-7 comment counters
// (#134 closeout). That closes the card: the store now owns every
// entity the views resolve, end to end.
//
// Per-entity cache (ADR-2, #135): every changed entity row write-
// throughs to the cache under its `type:id` key — the vocabulary, the
// join sets and the workspace id indexes live in `entity-cache.ts`
// alongside the cold-paint hydration. The rule is one line: the cache
// mirrors exactly what the merge landed (unchanged rows skip the put,
// a guarded row caches the op's value, never the snapshot's older
// read), and a durable merge deletes what it supersedes.
import { createContext, createStore, snapshot, useContext } from 'solid-js';

import { cachePut } from './cache';
import {
  cardKey,
  cardTagsKey,
  hydrateBoardFromCache,
  hydrateWorkspaceFromCache,
  listKey,
  putWorkspaceIndex,
  tagKey,
} from './entity-cache';
import { captureSyncIngestMalformed } from './telemetry';
import { BOARD_ENTITY, cardGuard, listGuard, tagGuard } from './sync';
import { createWorkspaceSlices } from './entity-store-workspace';
import type { BoardOpPayload } from './board-ops';
import { FINISHED, marked } from './card-links';
import type { BoardSnapshot, BoardSummary, BoardsSnapshot, CardView, ListRow } from './boards';
import type { Member, WorkspaceDetail } from './workspaces';
import type { WorkspaceOpPayload } from './workspace-ops';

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

/** A card row, minus the embedded tag chips AND the comment stats —
 * the tags derive from the `card_tags` links (`tagsOfCard`) and the
 * counts from the counter row (`counterByCard`), never a second copy
 * on the row (the same rule that moved tag names off event rows). */
export type CardEntity = Omit<CardView, 'tags' | 'comment_count' | 'last_comment_at'>;

/** A `card_counters` row (ADR-7) — the trigger's materialized comment
 * stats, keyed by card id. The unseen badge's ONE reference: the card
 * row no longer embeds a copy, so a comment lands on exactly one row. */
export type CardCounterEntity = {
  card_id: string;
  comment_count: number;
  last_comment_at: string | null;
};

/** A list row — immutable shape from the snapshot; renames patch the
 * one row in place. */
export type ListEntity = ListRow;

/** A board row — the one place a board's name, description, policy and
 *  retire state live (#134 phase 2, fourth slice). Retired boards drop
 *  out (the dashboard's live unit excludes them, #268; a revive
 *  re-ingests the row from its snapshot). */
export type BoardEntity = BoardSummary;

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

/** The store's shape — exported for the workspace-slice module
 *  (`entity-store-workspace.ts`), which operates on the same state
 *  through the same setter. */
export type State = {
  /** tag id → row. The one place a tag's name lives. */
  tags: Record<string, TagEntity>;
  /** card id → tag id → join row. */
  cardTags: Record<string, Record<string, CardTagLink>>;
  /** workspace id → tag id → true. An id index, not a copy of the rows;
   * `tagsOfWorkspace` resolves and sorts at read time, so a rename
   * re-sorts without touching the index. */
  workspaceTagIds: Record<string, Record<string, true>>;
  /** card id → row. The one place a card's title, position and stats
   * live (#134 phase 2) — stats means everything EXCEPT the comment
   * counts, which live on the counter row below (one reference). */
  cards: Record<string, CardEntity>;
  /** card id → the ADR-7 counter row (#134 closeout). Written at the
   * two seams every entity uses — the snapshot ingest and the op path —
   * and read through `counterByCard`. Deliberately NOT cached (ADR-2,
   * #135): every board snapshot already carries each card's counter
   * (the board read joins `card_counters`), so the store refills them
   * for free on the first ingest — a separate cache entry would cost an
   * IndexedDB write on every comment (the most frequently invalidated
   * row in the app) to save nothing at cold paint, and a stale cached
   * count is wrong in the one direction a badge must never be (a false
   * "all seen" hides new comments). The per-device seen half of the
   * badge stays in `lib/seen.ts`: read state is not a server entity —
   * the store's write paths have no seam for a UI click, its `clear`
   * (sign-out) must not drop markers the device still holds, and
   * localStorage already persists them. */
  counters: Record<string, CardCounterEntity>;
  /** list id → row. */
  lists: Record<string, ListEntity>;
  /** list id → card id → true. The membership index; `cardsOfList`
   * resolves and sorts at read time, so a drag re-sorts without
   * touching the index. */
  listCardIds: Record<string, Record<string, true>>;
  /** board id → list id → true. Same id-index shape. */
  boardListIds: Record<string, Record<string, true>>;
  /** board id → row. The one place a board's name and policy live
   *  (#134 phase 2, fourth slice). */
  boards: Record<string, BoardEntity>;
  /** workspace id → board id → true. */
  workspaceBoardIds: Record<string, Record<string, true>>;
  /** member user id → row. The one place a member's role and profile
   * live (#134 phase 2, slice 3). */
  members: Record<string, MemberEntity>;
  /** workspace id → member user id → true. */
  workspaceMemberIds: Record<string, Record<string, true>>;
  /** person team id → account id (content points at the person team). */
  personAccounts: Record<string, string>;
  /** workspace id → account id → person team id. */
  workspacePeople: Record<string, Record<string, string>>;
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
  /** The workspace-op decode (the dashboard's ops, #134): a board
   *  retire/delete drops the store row the same instant the view
   *  applies. A create mints a TEMP id the store never carries — the
   *  echo's snapshot ingests the durable row. */
  writeWorkspaceOp: (payload: WorkspaceOpPayload, now: string) => void;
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
  /** Upsert board rows (#134, fourth slice). Rows carry their own
   *  workspace id (the dashboard's snapshot spans workspaces);
   *  `rebuild` (the dashboard's durable emission — the RLS-filtered
   *  authority for every workspace it carries) recomputes every
   *  workspace index from the rows, so boards that vanished (retired,
   *  deleted, access lost) drop out. */
  writeBoards: (rows: BoardSummary[], options?: { rebuild?: boolean }) => void;
  /** Remove one board row and its index entries (the retire/delete op
   *  path's decode). */
  removeBoard: (boardId: string) => void;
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
  /** The card's ADR-7 counter row — the comment stats the unseen badge
   *  derives from (#134 closeout). Undefined until a snapshot or a
   *  comment op has landed for the card; the reading surface falls back
   *  to its slice for exactly that moment. */
  counterByCard: (id: string) => CardCounterEntity | undefined;
  /** The board's durable row (#134, fourth slice). */
  boardById: (id: string) => BoardEntity | undefined;
  /** The workspace's boards, newest-activity first (the dashboard
   *  merge's own order). Retired boards are absent — the live unit
   *  excludes them (#268). */
  boardsOfWorkspace: (workspaceId: string) => BoardEntity[];
  /** The list's cards, position-sorted (the view merge's own order,
   * `sortBoardDraft`). Resolved cards stay — the view filters them, the
   * store keeps the rows (a resolved card is hidden, not gone, 0059). */
  cardsOfList: (listId: string) => CardEntity[];
  /** The member's durable row. */
  memberById: (id: string) => MemberEntity | undefined;
  /** The member behind a person team — what content ids resolve with. */
  memberByPersonId: (personId: string) => MemberEntity | undefined;
  /** An account's person team in one workspace, when known. */
  personIdOf: (workspaceId: string, userId: string) => string | null;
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
  /** The dashboard's durable emission (#134, fourth slice): the
   *  RLS-filtered board list across the viewer's workspaces, newest
   *  activity first. `keep` is the engine's in-flight guard set
   *  (#243) — board ops guard RAW board ids (the registry's
   *  `guardsForBoardsOp` mints raw, like members today). */
  ingestBoardsSnapshot: (snapshot: BoardsSnapshot, keep?: ReadonlySet<string>) => void;
  /** A durable workspace detail: the full tag vocabulary, re-indexed.
   *  `keep` is the engine's in-flight guard set (#243): a relayed rename
   *  the snapshot's read predates must not revert the store — a guarded
   *  row keeps the value the op already wrote. */
  ingestWorkspaceDetail: (detail: WorkspaceDetail, keep?: ReadonlySet<string>) => void;

  // ── cold paint (ADR-2, #135): read-before-fetch from the cache ──────
  /** Fill the store from the per-entity cache before a snapshot lands —
   *  fire-and-forget, never blocks the open. Fill-only: a row the store
   *  holds is newer by construction and is never regressed (checks run
   *  inside the draft, so a snapshot queued just ahead is respected).
   *  Once a snapshot has been ingested for the scope, hydration is a
   *  no-op — the store is authoritative and live from then on. */
  hydrateBoardFromCache: (boardId: string) => Promise<void>;
  /** The workspace roster's cold paint (same contract). */
  hydrateWorkspaceFromCache: (workspaceId: string) => Promise<void>;
};

export function createEntityStore(): EntityStore {
  const [state, setState] = createStore<State>({
    tags: {},
    cardTags: {},
    workspaceTagIds: {},
    cards: {},
    counters: {},
    lists: {},
    listCardIds: {},
    boardListIds: {},
    boards: {},
    workspaceBoardIds: {},
    members: {},
    workspaceMemberIds: {},
    personAccounts: {},
    workspacePeople: {},
    teams: {},
    workspaceTeamIds: {},
    teamMembers: {},
    boardAccess: {},
    workspaceAccessIds: {},
    teamAccess: {},
    workspaceTeamAccessIds: {},
  });

  const writeTags: EntityStore['writeTags'] = (workspaceId, rows, options) => {
    // Decide the entities that land, keeping unchanged rows' identity
    // stable — a re-ingested snapshot must not churn references for every
    // selector watching it. `changed` carries only the rows that differ:
    // the cache write-through skips unchanged rows, so a poll's re-ingest
    // rewrites nothing.
    const merged: TagEntity[] = [];
    const changed: TagEntity[] = [];
    let priorTagIds: string[] = [];
    setState((draft) => {
      priorTagIds = Object.keys(snapshot(draft.workspaceTagIds[workspaceId]) ?? {});
      for (const row of rows) {
        const existing = snapshot(draft.tags[row.id]);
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
      for (const entity of changed) draft.tags[entity.id] = entity;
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
    putWorkspaceIndex(
      'tags',
      workspaceId,
      priorTagIds,
      merged.map((e) => e.id),
      options?.rebuild,
    );
  };

  const writeCardTagLinks: EntityStore['writeCardTagLinks'] = (cardId, tagIds) => {
    let changed = false;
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
      changed = true;
    });
    // The link set is the cold paint's derivation input (chips derive
    // card → links → tags), so it rides the cache with the rows.
    if (changed) cachePut(cardTagsKey(cardId), tagIds);
  };

  // ── cards + lists (#134 phase 2) ──────────────────────────────────────
  // The same identity-stable merge writeTags runs: a re-ingested snapshot
  // must not churn references for every selector watching a row, and the
  // write skips rows that did not change. Changed rows write through to
  // the cache (#135) as `card:${id}` / `list:${id}` — the same value the
  // merge landed, so a guarded row caches what the op wrote, never the
  // snapshot's older read.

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
    a.status_line === b.status_line &&
    a.needs_you === b.needs_you &&
    JSON.stringify([a.links, a.claim, a.questions]) ===
      JSON.stringify([b.links, b.claim, b.questions]) &&
    a.priority === b.priority &&
    a.assignees.length === b.assignees.length &&
    a.assignees.every((id, index) => id === b.assignees[index]);

  const sameList = (a: ListEntity, b: ListEntity) =>
    a.board_id === b.board_id &&
    a.name === b.name &&
    a.position === b.position &&
    a.column_id === b.column_id &&
    a.resolves_cards === b.resolves_cards &&
    a.created_at === b.created_at &&
    a.client_op === b.client_op &&
    a.description === b.description &&
    a.deleted_at === b.deleted_at &&
    a.deleted_by === b.deleted_by;

  /** The op decode's patch write: merge one card's changed fields into
   * its row, keeping the row's identity when nothing differs. */
  const patchCard = (id: string, patch: Partial<CardEntity>) => {
    // Reads before writes: the merge's verdict is computed from the
    // existing row, then the whole next row lands in one store write —
    // and the same next row is what the cache holds (write-through
    // mirrors the store, never a partial read of it).
    const existing = state.cards[id];
    if (!existing) return; // a temp id, or an already-gone row — nothing to patch
    const next: CardEntity = { ...existing, ...patch };
    if (sameCard(existing, next)) return; // identity-stable: no write, no churn
    setState((draft) => {
      draft.cards[id] = next;
    });
    cachePut(cardKey(id), next);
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
          ...(existing.list_id === payload.listId ? {} : { needs_you: false }),
          ...(payload.finish
            ? { resolved_at: payload.finish.at, resolved_by: payload.finish.by, ...FINISHED }
            : {}),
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
          ...(payload.resolved ? FINISHED : {}),
        });
        return;
      }
      case 'mark-card': {
        const existing = state.cards[payload.cardId];
        if (existing) patchCard(payload.cardId, marked(existing, payload.change));
        return;
      }
      case 'comment-created': {
        // The counter row is the ONE place the comment stats live — the
        // card row carries no copy to patch (one reference, L2 rule 1).
        // A provisional target (temp id) has no counter yet and no
        // durable row: the echo's snapshot ingests both.
        const existing = state.counters[payload.cardId];
        if (!existing && !state.cards[payload.cardId]) return;
        const next: CardCounterEntity = {
          card_id: payload.cardId,
          comment_count: (existing?.comment_count ?? 0) + 1,
          last_comment_at: payload.createdAt,
        };
        setState((draft) => {
          draft.counters[payload.cardId] = next;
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

  // ── cold paint latches (ADR-2, #135) ──────────────────────────────────
  // Hydration is only meaningful BEFORE the first snapshot for its scope:
  // the cache is a stale read of an older state, and the store becomes
  // authoritative the instant a durable snapshot ingests (its merge
  // rebuilds the scope's indexes and prunes what vanished). A fill that
  // lands after that ingest would resurrect rows the snapshot deleted —
  // a member the roster pruned re-enters through the cache (the cache's
  // row entry survives a rebuild that only re-indexes). So each snapshot
  // ingest LATCHES its scope, and both the entry point and the fill's
  // final application check the latch: a hydration racing a snapshot
  // either lands before it (the snapshot's merge replaces the cached
  // rows in the pass it already owns) or not at all. The store is live
  // from the first ingest — realtime and polls keep it fresh — so the
  // cache has nothing left to add.
  const latched = new Set<string>();
  const boardLatch = (boardId: string) => `board:${boardId}`;
  const wsLatch = (workspaceId: string) => `ws:${workspaceId}`;

  const clear: EntityStore['clear'] = () => {
    // Memory rows only — the sign-out path's cachePurge owns the cached
    // half (the store is user-scoped exactly like the cache, L2 rule 6,
    // and a purge holds writes off until the next scope arrives). The
    // latches reset with the rows: the next scope's snapshot re-latches.
    latched.clear();
    setState((draft) => {
      draft.tags = {};
      draft.cardTags = {};
      draft.workspaceTagIds = {};
      draft.cards = {};
      draft.counters = {};
      draft.lists = {};
      draft.listCardIds = {};
      draft.boardListIds = {};
      draft.boards = {};
      draft.workspaceBoardIds = {};
      draft.members = {};
      draft.workspaceMemberIds = {};
      draft.personAccounts = {};
      draft.workspacePeople = {};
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

  const counterByCard: EntityStore['counterByCard'] = (id) => state.counters[id];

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
    // The board row itself joins the store (#134, fourth slice) — the
    // dashboard resolves it by id. A denied snapshot's placeholder row
    // (the EMPTY_BOARD shape) never lands: it is not the board. An
    // in-flight board rename guards the literal `board` key (the
    // registry's BOARD_ENTITY) — the guarded row keeps the name the op
    // already wrote (#243).
    if (!snapshot.denied && snapshot.board.id) {
      const guarded =
        keep?.has(BOARD_ENTITY) && state.boards[snapshot.board.id]
          ? state.boards[snapshot.board.id]
          : snapshot.board;
      workspace.writeBoards([guarded]);
    }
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
      const { tags: _chips, comment_count: _count, last_comment_at: _lastComment, ...row } = card;
      return (keep?.has(cardGuard(card.id)) && state.cards[card.id]) || row;
    });
    // The counters ride the same pass (ADR-7): the snapshot's card rows
    // carry the trigger's freshest stats. A guarded card's op already
    // wrote the store's counter (comment-created lands before its echo)
    // — the snapshot's read predates that write, so the store's value
    // stays (#243, the same guard the card row obeys).
    const counterRows: CardCounterEntity[] = snapshot.cards
      .filter((card) => !(keep?.has(cardGuard(card.id)) && state.counters[card.id]))
      .map((card) => ({
        card_id: card.id,
        comment_count: card.comment_count ?? 0,
        last_comment_at: card.last_comment_at ?? null,
      }));
    applyCardRows(boardId, listRows, cardRows, { rebuild: true });
    applyCounterRows(counterRows);
  };

  /** Merge card and list rows into the store — the ingest pass and the
   *  cold-paint hydration share one writer so their semantics cannot
   *  drift. Identity-stable: a row the store already holds unchanged
   *  keeps its reference (the poll re-ingests the whole board every
   *  cycle — churn here would re-run every watching selector).
   *
   *  `rebuild` (a durable snapshot: authoritative for the board it
   *  carries) rebuilds the board's list index and each carried list's
   *  card index — entries that vanished drop out. Without it (the
   *  hydration's fill-only pass) the indexes only gain ids.
   *
   *  `fillOnly` never overwrites a row the store already holds: a
   *  hydrated cached read is OLDER than any row the store holds by
   *  construction — the store wrote that row after the cache entry
   *  landed — so the merge skips it (the #243 guard rule, applied at
   *  hydration's layer). Without it the merge itself decides
   *  changed-vs-unchanged and writes the changed rows through to the
   *  cache (the guard already ran: the cached value is the store's). */
  const applyCardRows = (
    boardId: string,
    listRows: ListEntity[],
    cardRows: CardEntity[],
    options: { rebuild?: boolean; fillOnly?: boolean } = {},
  ) => {
    const mergedLists: ListEntity[] = [];
    const changedLists: ListEntity[] = [];
    const mergedCards: CardEntity[] = [];
    const changedCards: CardEntity[] = [];
    // One draft pass: what is stored is compared as plain data (`snapshot`),
    // then the rows that differ land, then the indexes.
    setState((draft) => {
      for (const row of listRows) {
        const existing = snapshot(draft.lists[row.id]);
        if (existing && (options.fillOnly || sameList(existing, row))) {
          mergedLists.push(existing);
          continue;
        }
        mergedLists.push(row);
        changedLists.push(row);
      }
      for (const row of cardRows) {
        const existing = snapshot(draft.cards[row.id]);
        if (existing && (options.fillOnly || sameCard(existing, row))) {
          mergedCards.push(existing);
          continue;
        }
        mergedCards.push(row);
        changedCards.push(row);
      }
      for (const row of changedLists) draft.lists[row.id] = row;
      for (const row of changedCards) draft.cards[row.id] = row;
      if (options.rebuild) {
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
      } else {
        // Accumulate (the hydration's fill-only pass): the indexes only
        // gain ids, and only for lists this pass actually carried — a
        // vanished list's ghost membership is the rebuild's job to drop.
        if (boardId && mergedLists.length > 0) {
          const listIds = { ...draft.boardListIds[boardId] };
          for (const row of mergedLists) listIds[row.id] = true;
          draft.boardListIds[boardId] = listIds;
        }
        const carried = new Set(mergedLists.map((row) => row.id));
        for (const row of mergedCards) {
          if (!carried.has(row.list_id)) continue;
          const ids = { ...draft.listCardIds[row.list_id] };
          ids[row.id] = true;
          draft.listCardIds[row.list_id] = ids;
        }
      }
    });
    // Write-through only what changed — the cache holds exactly what the
    // store landed, never a rewrite of an identical row (a fill-only
    // pass reads rows the cache already holds; re-putting them would
    // churn IndexedDB and refresh LRU clocks for nothing).
    if (!options.fillOnly) {
      for (const row of changedLists) cachePut(listKey(row.id), row);
      for (const row of changedCards) cachePut(cardKey(row.id), row);
    }
  };

  /** The counter rows' writer (#134 closeout): identity-stable like the
   *  card rows (the poll re-ingests the whole board every cycle — an
   *  unchanged count must not re-run every badge), and deliberately
   *  write-through-less: counters do not cache (the rationale lives on
   *  the state field above). */
  const applyCounterRows = (rows: CardCounterEntity[]) => {
    setState((draft) => {
      for (const row of rows) {
        const existing = snapshot(draft.counters[row.card_id]);
        if (
          existing?.comment_count === row.comment_count &&
          existing.last_comment_at === row.last_comment_at
        )
          continue;
        draft.counters[row.card_id] = row;
      }
    });
  };

  // The workspace-scoped slices (members, teams, memberships, access,
  // boards — #134 slices 3–4) run on the same state through the same
  // setter; the split is the file-size rule's (card #137), not a
  // boundary: these are still the one store.
  const workspace = createWorkspaceSlices({
    state,
    setState: (fn) => setState(fn),
    writeTags,
  });

  // ── the latched ingest wrappers (the snapshot paths above) ────────────
  const ingestBoardSnapshotLatched: EntityStore['ingestBoardSnapshot'] = (snapshot, keep) => {
    ingestBoardSnapshot(snapshot, keep);
    const boardId = snapshot?.board?.id;
    if (boardId) latched.add(boardLatch(boardId));
  };

  const ingestWorkspaceDetailLatched: EntityStore['ingestWorkspaceDetail'] = (detail, keep) => {
    workspace.ingestWorkspaceDetail(detail, keep);
    if (detail?.workspace?.id) latched.add(wsLatch(detail.workspace.id));
  };

  return {
    ...workspace,
    writeTags,
    writeCardTagLinks,
    writeBoardOp,
    clear,
    tagById,
    tagsOfCard,
    tagsOfWorkspace,
    cardById,
    counterByCard,
    cardsOfList,
    ingestBoardSnapshot: ingestBoardSnapshotLatched,
    ingestWorkspaceDetail: ingestWorkspaceDetailLatched,
    hydrateBoardFromCache: (boardId) => {
      const latch = boardLatch(boardId);
      if (!boardId || latched.has(latch)) return Promise.resolve();
      return hydrateBoardFromCache(boardId, (recipe) => {
        if (latched.has(latch)) return;
        setState(recipe);
      });
    },
    hydrateWorkspaceFromCache: (workspaceId) => {
      const latch = wsLatch(workspaceId);
      if (!workspaceId || latched.has(latch)) return Promise.resolve();
      return hydrateWorkspaceFromCache(workspaceId, (recipe) => {
        if (latched.has(latch)) return;
        setState(recipe);
      });
    },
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
