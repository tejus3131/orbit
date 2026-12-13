// The per-entity cache layer (ADR-2, #135) — the cache-key vocabulary,
// the workspace-index write-through and the cold-paint hydration. The
// store's write paths call into this module, nothing else does.
//
// Keys are `type:id` per entity plus the join sets a surface derives
// from (`card-tags:${cardId}`, `team-members:${teamId}`) and the
// per-workspace id indexes (`ws-tags:${id}`, `ws-members:${id}`,
// `ws-teams:${id}` — ids only, never a row copy). The cache's own
// LRU/TTL posture (never blocks the open) is `cache.ts`'s; this layer
// only decides what lands.
import { cacheGet, cacheGetAll, cachePut } from './cache';

import type {
  CardEntity,
  CardTagLink,
  ListEntity,
  MemberEntity,
  State,
  TagEntity,
  TeamEntity,
  TeamMemberLink,
} from './entity-store';

export const tagKey = (id: string) => `tag:${id}`;
export const cardKey = (id: string) => `card:${id}`;
export const listKey = (id: string) => `list:${id}`;
export const memberKey = (id: string) => `member:${id}`;
export const teamKey = (id: string) => `team:${id}`;
export const cardTagsKey = (cardId: string) => `card-tags:${cardId}`;
export const teamMembersKey = (teamId: string) => `team-members:${teamId}`;
export const wsIndexKey = (kind: 'members' | 'teams' | 'tags', workspaceId: string) =>
  `ws-${kind}:${workspaceId}`;

/** Write-through a per-workspace id index when a write changed it.
 *  The index IS the store's own id set — the same pass updates both —
 *  and the cache holds only ids, never a row copy (the rows are the
 *  `type:id` entries themselves). Reads lag writes (the store lands on
 *  the microtask), so the final index set is COMPUTED, never read
 *  back: a rebuild replaces the prior set outright; an upsert only
 *  ever adds to it. */
export const putWorkspaceIndex = (
  kind: 'members' | 'teams' | 'tags',
  workspaceId: string,
  prior: string[],
  ids: string[],
  rebuild?: boolean,
) => {
  if (!workspaceId) return;
  const next = rebuild ? ids : [...new Set([...prior, ...ids])];
  if (next.length === prior.length && next.every((id) => prior.includes(id))) return;
  cachePut(wsIndexKey(kind, workspaceId), next);
};

/** The store's draft writer, handed over by the store (the fill-only
 *  checks below must run INSIDE the draft — see the hydration notes). */
type Fill = (recipe: (draft: State) => void) => void;

// ── cold paint: read-before-fetch from the per-entity cache ────────────
// A cold open may paint before its snapshot lands: the cached rows
// fill the store fire-and-forget (never blocks the open, L2 rule 7),
// and the snapshot's own merge — the pass the store already owns —
// replaces them when it arrives. Fill-only by construction: a row the
// store holds is NEWER than any cache entry (the store wrote it after
// the entry landed), so hydration skips it — a cached older read can
// never overwrite a fresher in-flight row, and the #243 guard's keep
// set protects a hydrated row exactly like a locally-written one.
//
// The existence checks run INSIDE the draft, not against the store
// proxy: reads outside lag writes (the store lands on the microtask),
// so a snapshot write queued just ahead of this one is only visible to
// the draft — checking there is what makes "never regress" hold under
// a race, not just in the quiet case. The store also latches each
// scope once a snapshot ingests (entity-store.ts): after that the
// store is authoritative and live, and a late fill could only
// resurrect rows the snapshot's rebuild deleted — so the fill is a
// no-op from then on.

export const hydrateBoardFromCache = async (boardId: string, fill: Fill): Promise<void> => {
  if (!boardId) return;
  const [listEntries, cardEntries] = await Promise.all([
    cacheGetAll<ListEntity>('list:'),
    cacheGetAll<CardEntity>('card:'),
  ]);
  // A deleted list (deleted_at set — the store keeps soft-deleted
  // rows) never hydrates; a hard-deleted one simply has no row left.
  const lists = listEntries.filter((row) => row.board_id === boardId && !row.deleted_at);
  const cards = cardEntries.filter((row) => row.board_id === boardId);
  // The chips: each card's cached link set (only where the store holds
  // none — an op's tag change is newer), then the tag rows behind
  // them. A stale index entry is harmless: its row reads as a miss.
  const tagIds = new Set<string>();
  const linkSets: Array<{ cardId: string; links: string[] }> = [];
  for (const row of cards) {
    const links = await cacheGet<string[]>(cardTagsKey(row.id));
    if (!links) continue;
    linkSets.push({ cardId: row.id, links });
    for (const tagId of links) tagIds.add(tagId);
  }
  const tagRows = (
    await Promise.all([...tagIds].map((id) => cacheGet<TagEntity>(tagKey(id))))
  ).filter((row): row is TagEntity => row !== null);
  if (lists.length === 0 && cards.length === 0 && linkSets.length === 0) return;
  fill((draft) => {
    for (const row of lists) if (!draft.lists[row.id]) draft.lists[row.id] = row;
    for (const row of cards) if (!draft.cards[row.id]) draft.cards[row.id] = row;
    // The membership indexes only gain ids — the snapshot's rebuild is
    // what prunes them (a vanished list's ghost membership is its job).
    if (lists.length > 0) {
      const listIds = { ...draft.boardListIds[boardId] };
      for (const row of lists) listIds[row.id] = true;
      draft.boardListIds[boardId] = listIds;
    }
    const carried = new Set(lists.map((row) => row.id));
    for (const row of cards) {
      if (!carried.has(row.list_id)) continue;
      const ids = { ...draft.listCardIds[row.list_id] };
      ids[row.id] = true;
      draft.listCardIds[row.list_id] = ids;
    }
    for (const { cardId, links } of linkSets) {
      if (draft.cardTags[cardId]) continue;
      const next: Record<string, CardTagLink> = {};
      for (const tagId of links) next[tagId] = { card_id: cardId, tag_id: tagId };
      draft.cardTags[cardId] = next;
    }
    for (const row of tagRows) if (!draft.tags[row.id]) draft.tags[row.id] = row;
  });
};

export const hydrateWorkspaceFromCache = async (workspaceId: string, fill: Fill): Promise<void> => {
  if (!workspaceId) return;
  const [memberIds, teamIds, tagIds] = await Promise.all([
    cacheGet<string[]>(wsIndexKey('members', workspaceId)),
    cacheGet<string[]>(wsIndexKey('teams', workspaceId)),
    cacheGet<string[]>(wsIndexKey('tags', workspaceId)),
  ]);
  const load = async <T>(ids: string[] | null, key: (id: string) => string): Promise<T[]> => {
    const out: T[] = [];
    for (const id of ids ?? []) {
      const row = await cacheGet<T>(key(id));
      if (row !== null) out.push(row);
    }
    return out;
  };
  const members = await load<MemberEntity>(memberIds, memberKey);
  const teams = await load<TeamEntity>(teamIds, teamKey);
  const tags = await load<TagEntity>(tagIds, tagKey);
  const linkSets: Array<{ teamId: string; links: TeamMemberLink[] }> = [];
  for (const team of teams) {
    const links = await cacheGet<TeamMemberLink[]>(teamMembersKey(team.id));
    if (links) linkSets.push({ teamId: team.id, links });
  }
  if (members.length === 0 && teams.length === 0 && tags.length === 0) return;
  fill((draft) => {
    for (const row of members) {
      if (!draft.members[row.user_id]) draft.members[row.user_id] = row;
      if (!row.person_id) continue;
      draft.personAccounts[row.person_id] = row.user_id;
      draft.workspacePeople[workspaceId] ??= {};
      draft.workspacePeople[workspaceId][row.user_id] ??= row.person_id;
    }
    for (const row of teams) if (!draft.teams[row.id]) draft.teams[row.id] = row;
    for (const row of tags) if (!draft.tags[row.id]) draft.tags[row.id] = row;
    for (const { teamId, links } of linkSets) {
      if (draft.teamMembers[teamId]) continue;
      const next: Record<string, TeamMemberLink> = {};
      for (const link of links) next[link.user_id] = link;
      draft.teamMembers[teamId] = next;
    }
    // The workspace indexes gain the hydrated ids — the detail's
    // rebuild is what prunes them.
    const indexUnder = (index: Record<string, Record<string, true>>, ids: string[]) => {
      if (ids.length === 0) return;
      const set = { ...index[workspaceId] };
      for (const id of ids) set[id] = true;
      index[workspaceId] = set;
    };
    indexUnder(
      draft.workspaceMemberIds,
      members.map((row) => row.user_id),
    );
    indexUnder(
      draft.workspaceTeamIds,
      teams.map((row) => row.id),
    );
    indexUnder(
      draft.workspaceTagIds,
      tags.map((row) => row.id),
    );
  });
};
