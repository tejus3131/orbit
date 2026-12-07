// Cross-board references and workspace search: the chatbox's # dropdown
// targets and the GitHub-issues-style card search. RLS scopes every row
// to what the caller can see.
import { createSupabaseRequestClient } from '../../server/supabase';
import { exactFirst, parseCardQuery } from '../search-query';
import { assertId, requireUser } from './helpers';

/** A card reference target: any card on any board this caller can see. */
export type CrossCard = {
  id: string;
  number: number | null;
  title: string;
  board_id: string;
  board_name: string;
};

/** Every card the caller can see across the workspace's boards — the
 *  chatbox's # dropdown (cross-board references) searches this list. */
export async function getCrossBoardCards(workspaceId: string): Promise<CrossCard[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const wsId = assertId(workspaceId, 'workspace id');
  const { data, error } = await supabase
    .from('cards')
    .select('id, number, title, boards!inner(id, name, workspace_id)')
    .eq('boards.workspace_id', wsId)
    // Retired boards leave the # dropdown (#268) — a picker, so only
    // live boards are offered for new references.
    .is('boards.retired_at', null)
    .not('number', 'is', null)
    .order('updated_at', { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => {
    const board = row.boards as unknown as { id: string; name: string };
    return {
      id: row.id,
      number: row.number,
      title: row.title,
      board_id: board.id,
      board_name: board.name,
    };
  });
}

/** One search hit: a card across the workspace, with everything the
 *  results list shows. */
export type SearchHit = {
  id: string;
  number: number | null;
  title: string;
  board_id: string;
  board_name: string;
  priority: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** Set when the card is resolved (hidden from its board — 0059). */
  resolved_at: string | null;
  assignees: string[];
  tags: { id: string; name: string }[];
  comment_count: number;
};

/** Workspace-wide card search — the GitHub-issues view: any card on any
 *  board of the given workspace that the caller can see, filtered by
 *  text, tags, priority, assignee, creator, or board. RLS scopes every
 *  row. The workspace filter rides the SQL, so results never leak
 *  across workspaces (#225). */
export async function searchCards(
  workspaceId: string,
  filters: {
    query?: string;
    tagIds?: string[];
    /** Legacy single-select values (kept for older callers). */
    priority?: string;
    assigneeId?: string;
    creatorId?: string;
    /** Multi-select facets; a '__none' entry means "missing this thing". */
    priorities?: string[];
    assigneeIds?: string[];
    creatorIds?: string[];
    boardId?: string;
    /** Multi-board facet (a superset of boardId). */
    boardIds?: string[];
    /** Resolved state (0059): unresolved (the default) / resolved / both. */
    resolved?: 'unresolved' | 'resolved' | 'both';
    /** Cardinality filters: cards missing the thing. */
    unassigned?: boolean;
    noPriority?: boolean;
    untagged?: boolean;
  },
): Promise<SearchHit[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);

  // Creator facet: multi-select union (legacy single value rides along).
  const creatorIds = [
    ...(filters.creatorIds ?? []),
    ...(filters.creatorId ? [filters.creatorId] : []),
  ].filter((id) => id && id !== '__none');
  // Priority facet: a set of priorities plus (optionally) "no priority".
  const priorities = [
    ...(filters.priorities ?? []),
    ...(filters.priority && filters.priority !== '__none' ? [filters.priority] : []),
  ].filter((v) => v && v !== '__none');
  const includeNoPriority =
    (filters.priorities ?? []).includes('__none') ||
    filters.priority === '__none' ||
    filters.noPriority === true;
  // Assignee facet: union of the selected people's cards; '__none' (the
  // "Unassigned" leading option) adds cards with no assignees. The pure
  // "assigned to these people" case rides the card_assignees pre-fetch
  // below; the mixed union (people + Unassigned) rides one `or()` — the
  // people's card ids at the root plus the embed anti-join (no rows at
  // all, PostgREST's `embed is null`) — so it narrows BEFORE the cap
  // (#225). PostgREST accepts no embed column inside `or=()`, so the
  // ids ride the root `id`.
  const assigneeIds = [
    ...(filters.assigneeIds ?? []),
    ...(filters.assigneeId ? [filters.assigneeId] : []),
  ].filter((id) => id && id !== '__none');
  const includeUnassigned =
    (filters.assigneeIds ?? []).includes('__none') || filters.unassigned === true;
  let assignedCardIds: string[] | null = null;
  let assigneeUnion: string | null = null;
  if (assigneeIds.length > 0 && !includeUnassigned) {
    const { data: mine } = await supabase
      .from('card_assignees')
      .select('card_id')
      .in('user_id', assigneeIds);
    assignedCardIds = [...new Set((mine ?? []).map((row) => row.card_id as string))];
  } else if (assigneeIds.length > 0 && includeUnassigned) {
    // The union narrows BEFORE the cap too: the people's cards by id
    // (the same pre-fetch as the pure case — PostgREST takes no embed
    // column inside or=(); probed: PGRST100) OR the embed anti-join for
    // the unassigned half. An empty id list parses (`in.()`), so the
    // degenerate case keeps one shape.
    const { data: mine } = await supabase
      .from('card_assignees')
      .select('card_id')
      .in('user_id', assigneeIds);
    assigneeUnion = `id.in.(${[...new Set((mine ?? []).map((row) => row.card_id as string))].join(',')}),card_assignees.is.null`;
  }
  // Tag facet: a card matches when it carries ANY selected tag. Applied
  // as a parent-row filter on the embedded card_tags, so it narrows
  // BEFORE the 200-row cap — a tag-filtered search can no longer miss
  // matches beyond the newest 200 cards (#225). The returned embeds stay
  // unfiltered, so each hit still lists all its tags.
  const tagIds = (filters.tagIds ?? []).filter((id) => id && id !== '');

  // Everything but the text match, as a fresh query each time.
  const filtered = () => {
    let query = supabase
      .from('cards')
      .select(
        'id, number, title, priority, resolved_at, created_by, created_at, updated_at, boards!inner(id, name), card_assignees(user_id), card_tags(tags(id, name))',
      )
      // The current workspace only — the page is a workspace view, and
      // without this the query spans every workspace the user can see.
      .eq('boards.workspace_id', workspaceId)
      .order('updated_at', { ascending: false })
      .limit(200);
    // The time capsule (0059): the default view is unresolved cards only;
    // the resolved shelf and the "both" view opt in explicitly.
    if (filters.resolved !== 'both') {
      query =
        filters.resolved === 'resolved'
          ? query.not('resolved_at', 'is', null)
          : query.is('resolved_at', null);
    }
    // Retired boards leave the default search (#268): their cards stay
    // on the board (open any link), but never surface in these results.
    query = query.is('boards.retired_at', null);
    if (filters.boardIds && filters.boardIds.length > 0) {
      query = query.in('board_id', filters.boardIds);
    }
    if (creatorIds.length > 0) query = query.in('created_by', creatorIds);
    if (filters.boardId) query = query.eq('boards.id', filters.boardId);
    // The pure "no priority" case is a cheap SQL filter; mixed selections
    // (some priorities + no priority) resolve in the post-filter below.
    if (priorities.length === 0 && includeNoPriority) query = query.is('priority', null);
    if (assignedCardIds) query = query.in('id', assignedCardIds);
    if (assigneeUnion) query = query.or(assigneeUnion);
    if (tagIds.length > 0) query = query.in('card_tags.tag_id', tagIds);
    // The "untagged" facet is the embed anti-join (`card_tags is null` —
    // a card matches when NO card_tags row exists), so it narrows BEFORE
    // the cap like the tag facet above (#225). The post-filter re-check
    // stays as belt-and-braces.
    if (filters.untagged) query = query.is('card_tags', null);
    return query;
  };

  // A bare integer or #N is a card-number lookup (card #237). The exact
  // number matches get their own fetch, so the 200-row cap on the text
  // matches can never push the named card out of the results.
  const cardQuery = parseCardQuery(filters.query);
  const [exact, matched] = await Promise.all([
    cardQuery.number === null ? null : filtered().eq('number', cardQuery.number),
    cardQuery.filter ? filtered().or(cardQuery.filter) : filtered(),
  ]);
  const error = exact?.error ?? matched.error;
  if (error) throw new Error(error.message);
  const data = exactFirst(exact?.data ?? [], matched.data ?? []);

  const tagFilter = new Set(filters.tagIds ?? []);
  return data
    .map((row) => {
      const board = row.boards as unknown as { id: string; name: string };
      const tags = ((row.card_tags ?? []) as { tags: { id: string; name: string } | null }[])
        .map((link) => link.tags)
        .filter((tag): tag is { id: string; name: string } => tag !== null);
      return {
        id: row.id,
        number: row.number,
        title: row.title,
        board_id: board.id,
        board_name: board.name,
        priority: row.priority,
        created_by: row.created_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
        resolved_at: row.resolved_at,
        assignees: ((row.card_assignees ?? []) as { user_id: string }[]).map((a) => a.user_id),
        tags,
        comment_count: 0,
      };
    })
    .filter((hit) => {
      // The tag filter already ran in SQL, before the cap; this re-check
      // keeps the contract whole if an embed ever arrives unfiltered.
      if (tagFilter.size > 0 && !hit.tags.some((tag) => tagFilter.has(tag.id))) return false;
      if (filters.unassigned && hit.assignees.length > 0) return false;
      if (filters.unassigned === false && hit.assignees.length === 0) return false;
      if (filters.untagged && hit.tags.length > 0) return false;
      if (priorities.length > 0 || includeNoPriority) {
        const ok =
          priorities.includes(hit.priority ?? '') || (includeNoPriority && hit.priority == null);
        if (!ok) return false;
      }
      if (assigneeIds.length > 0 || includeUnassigned) {
        const ok =
          hit.assignees.some((a) => assigneeIds.includes(a)) ||
          (includeUnassigned && hit.assignees.length === 0);
        if (!ok) return false;
      }
      return true;
    });
}
