// Board reads: the one-shot snapshots and read helpers the UI, the sync
// engine and the live producers share. All queries run through the
// request-scoped Supabase client, so RLS decides what each caller sees
// (boards: only memberships; cards: only member boards).
import { query } from '@solidjs/router';

import { createSupabaseRequestClient } from '../../server/supabase';
import { requireUser } from '../require-user';
import { AuthRequiredError } from '../auth-required';
import { assertId, currentWorkspaceId, warnSlow } from './helpers';
import type { BoardSnapshot, BoardSummary, CardRow, CardView, ListRow } from './types';

/** Boards the caller is a member of (RLS decides — no query filters). */
export const getBoards = query(async (): Promise<BoardSummary[]> => {
  'use server';
  const supabase = createSupabaseRequestClient();
  // The current workspace (cookie choice, validated against membership):
  // the dashboard shows this workspace's boards.
  const workspaceId = await currentWorkspaceId(supabase);
  const queryBuilder = supabase
    .from('boards')
    .select(
      'id, name, description, owner_id, workspace_id, created_at, updated_at, client_op, access_delegation, retired_at, retired_by',
    )
    // Retired boards leave the dashboard (#268): they stay readable (a
    // link or mention still opens them) but never headline the lists.
    .is('retired_at', null);
  const { data, error } = workspaceId
    ? await queryBuilder.eq('workspace_id', workspaceId).order('updated_at', { ascending: false })
    : await queryBuilder.order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}, 'boards');

/** The dashboard's live unit: the current workspace's boards. */
/** Who's on a board, for the dashboard cards: people with explicit
 *  overrides and teams with grants (admins see everyone's; plain members
 *  see what RLS lets them). */
export type BoardAccessInfo = {
  users: { userId: string; access: 'edit' | 'view' }[];
  teams: { teamId: string; name: string; access: 'edit' | 'view' }[];
};

export type BoardsSnapshot = {
  boards: BoardSummary[];
  /** boardId → who has access (what the viewer may see). */
  access: Record<string, BoardAccessInfo>;
};

export const EMPTY_BOARDS: BoardsSnapshot = { boards: [], access: {} };

/** All boards + who's on them, for the sync engine's refresh path. */
export async function getBoardsSnapshot(): Promise<BoardsSnapshot> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // #251 — a gone session is a POSITIVE refusal, not an empty list:
  // RLS answers [] for the anonymous caller, and the dashboard's
  // refresh poll would merge that into a fake "no boards" view. The
  // poll's re-read is best-effort (its catch keeps the last good
  // list); a live source dies on this the same way it dies on the
  // board route, which is what ends the signed-in lie.
  if (!(await requireUser(supabase))) throw new AuthRequiredError();
  return boardsSnapshot(supabase);
}

/** The workspace's boards a board page can offer for cross-board
 *  citation: id + name, RLS-filtered to what the viewer can see. The
 *  # menu uses this so board backlinks are reachable from the composer
 *  (a board chip serializes as [name](board:<uuid>)). */
export async function getWorkspaceBoardList(
  workspaceId: string,
): Promise<{ id: string; name: string }[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const { data, error } = await supabase
    .from('boards')
    .select('id, name')
    .eq('workspace_id', assertId(workspaceId, 'workspace id'))
    // Retired boards leave the picker (#268): the # menu offers only
    // live boards for new backlinks. Existing links still open them —
    // navigation goes by id, never through this list.
    .is('retired_at', null)
    .order('name');
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({ id: row.id, name: row.name }));
}

/** One board snapshot, for tests and one-off reads. */
export async function getBoardSnapshot(boardId: string): Promise<BoardSnapshot> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // #251 — a gone session is a POSITIVE refusal, not "no access": RLS
  // hides the board from the anonymous caller, so without this the
  // cookieless re-read (the sync engine's refresh poll after a refused
  // write, a warm re-open) rendered the fake "You don't have access to
  // this board" over a session that simply died. requireUser returns
  // null only when the refusal is positive — transient failures throw,
  // and the caller retries as before (the poll re-read is best-effort).
  if (!(await requireUser(supabase))) throw new AuthRequiredError();
  return snapshot(supabase, assertId(boardId, 'board id'));
}

/**
 * The board's revision cursor alone (migration 0032) — the durable poll's
 * cheap first read: an unchanged board skips the full snapshot entirely
 * (six reads and the whole board over the wire for one number). Null when
 * the board — or the caller's access to it — doesn't exist; the caller
 * then takes the full path and gets the denied/empty snapshot it should.
 */
export async function getBoardRevision(boardId: string): Promise<number | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const { data, error } = await supabase
    .from('board_revisions')
    .select('revision')
    .eq('board_id', assertId(boardId, 'board id'))
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.revision ?? null;
}

export async function boardsSnapshot(
  supabase: ReturnType<typeof createSupabaseRequestClient>,
): Promise<BoardsSnapshot> {
  // One wave, not two: none of these reads depends on another — the access
  // rows are filtered to the fetched boards client-side below. On a distant
  // preview stack every Supabase round trip costs ~300 ms (#314), so the
  // old boards-then-access serialization paid a whole extra trip of wire.
  const [{ data, error }, [accessRows, teamAccessRows, teamRows]] = await Promise.all([
    supabase
      .from('boards')
      .select(
        'id, name, description, owner_id, workspace_id, created_at, updated_at, client_op, access_delegation, retired_at, retired_by',
      )
      // The dashboard's live unit excludes retired boards (#268): the fold
      // re-snapshots on every boards change, so a retire (an UPDATE) drops
      // the row here in one wake — no dedicated event kind needed.
      .is('retired_at', null)
      .order('updated_at', { ascending: false }),
    Promise.all([
      supabase.from('board_access').select('board_id, user_id, access'),
      supabase.from('board_team_access').select('board_id, team_id, access'),
      supabase.from('teams').select('id, name'),
    ]),
  ]);
  if (error) throw new Error(error.message);
  // Who's on each board (what RLS shows this viewer — admins see all
  // overrides, editors see their own; team grants show for team members
  // and board editors).
  const teamNames = new Map((teamRows.data ?? []).map((row) => [row.id as string, row.name]));
  const access: Record<string, BoardAccessInfo> = {};
  for (const row of (accessRows.data ?? []) as {
    board_id: string;
    user_id: string;
    access: 'edit' | 'view';
  }[]) {
    const bucket = access[row.board_id] ?? { users: [], teams: [] };
    bucket.users.push({ userId: row.user_id, access: row.access });
    access[row.board_id] = bucket;
  }
  for (const row of (teamAccessRows.data ?? []) as {
    board_id: string;
    team_id: string;
    access: 'edit' | 'view';
  }[]) {
    const bucket = access[row.board_id] ?? { users: [], teams: [] };
    bucket.teams.push({
      teamId: row.team_id,
      name: teamNames.get(row.team_id) ?? 'team',
      access: row.access,
    });
    access[row.board_id] = bucket;
  }
  return { boards: data ?? [], access };
}

export async function snapshot(
  supabase: ReturnType<typeof createSupabaseRequestClient>,
  boardId: string,
): Promise<BoardSnapshot> {
  const startedAt = Date.now();
  // One wave: the assignees ride the cards query as a join embed — the
  // cards read is already board-scoped and RLS-scoped, and PostgREST
  // applies the caller's RLS to the embedded card_assignees rows the same
  // way it did the old separate `.in('card_id', …)` leg. On a distant
  // preview stack every round trip costs ~300 ms (#314): the old
  // cards-then-assignees chain paid that twice per snapshot.
  const [boards, lists, cards, revisionRow, access] = await Promise.all([
    supabase.from('boards').select('*').eq('id', boardId).maybeSingle(),
    supabase
      .from('lists')
      .select('*')
      .eq('board_id', boardId)
      .order('position', { ascending: true }),
    // Comment stats ride the counters join (ADR-7, migration 0074) — the
    // old board_card_comment_stats aggregate leg is gone: five queries,
    // not six, and the stats are transactional rows now. Assignees ride
    // the same embed family (#314): one query, not the old six.
    supabase
      .from('cards')
      .select(
        '*, card_tags(tag_id, tags(id, name)), card_counters(comment_count, last_comment_at), card_assignees(user_id)',
      )
      .eq('board_id', boardId)
      .order('position', { ascending: true }),
    // The trustworthy per-board cursor (migration 0032): bumped by a
    // trigger in the same transaction as every board-scoped change —
    // deletions included, unlike the old activity head. (The 0032
    // deploy-window fallback to the activity head is gone: the window
    // closed with that release, and ADR-4 retires activity.)
    supabase.from('board_revisions').select('revision').eq('board_id', boardId).maybeSingle(),
    supabase.rpc('user_board_access', { p_board_id: boardId }),
  ]);
  const revision = revisionRow.data?.revision ?? 0;
  // RLS hides the row from access-less callers: that's "no access", not an
  // error — the stream keeps running so a later grant flips the page live.
  // A transient query ERROR (timeout, socket hiccup) is the opposite: data
  // is null but error is set — surfacing that as "no access" would bounce
  // an authorized viewer off the board until the next snapshot. Throw; the
  // stream retries and the previous snapshot stays on screen.
  if (boards.error) throw new Error(boards.error.message);
  if (!boards.data) {
    return {
      board: { ...EMPTY_BOARD, id: boardId },
      lists: [],
      cards: [],
      revision: 0,
      myAccess: null,
      denied: true,
    };
  }
  const assigneeMap = new Map<string, string[]>();
  for (const card of (cards.data ?? []) as unknown as {
    id: string;
    card_assignees?: { user_id: string }[] | null;
  }[]) {
    assigneeMap.set(
      card.id,
      (card.card_assignees ?? []).map((link) => link.user_id),
    );
  }
  const value: BoardSnapshot = {
    board: boards.data,
    lists: lists.data ?? [],
    cards: (
      cards.data as unknown as (CardRow & {
        card_tags?: { tag_id: string; tags: { id: string; name: string } | null }[];
        card_counters?:
          | { comment_count: number; last_comment_at: string | null }
          | { comment_count: number; last_comment_at: string | null }[]
          | null;
        card_assignees?: { user_id: string }[] | null;
      })[]
    ).map((card) => {
      // The one-to-one counters join: an object when the row exists,
      // null before a card's first comment (count 0, no last). PostgREST
      // shapes it as an object for unique FKs; the array arm is tolerance.
      const counter = Array.isArray(card.card_counters)
        ? card.card_counters[0]
        : card.card_counters;
      const { card_tags: _links, card_counters: _counter, card_assignees: _a, ...row } = card;
      return {
        ...row,
        comment_count: Number(counter?.comment_count ?? 0),
        last_comment_at: counter?.last_comment_at ?? null,
        assignees: assigneeMap.get(card.id) ?? [],
        tags: (_links ?? [])
          .map((link) => link.tags)
          .filter((tag): tag is { id: string; name: string } => tag !== null)
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    }),
    revision,
    myAccess: (access.data as 'edit' | 'view' | null) ?? null,
    denied: false,
  };
  warnSlow(startedAt, `board snapshot (${boardId})`);
  return value;
}

/** Fresh CardViews for exactly the touched cards — the fold's one small
 *  query per burst (the join rows — tags, assignees, comment stats — ride
 *  the view, not the event payload). Board-scoped, so events from other
 *  boards on the unfiltered card-side channels legitimately miss here. */
export async function fetchCardViews(
  supabase: ReturnType<typeof createSupabaseRequestClient>,
  boardId: string,
  cardIds: Set<string>,
): Promise<CardView[]> {
  if (cardIds.size === 0) return [];
  const ids = [...cardIds];
  // Comment stats ride the counters join (ADR-7, migration 0074) — the
  // card_comments aggregation leg is gone.
  const [cardsRes, assigneesRes] = await Promise.all([
    supabase
      .from('cards')
      .select('*, card_tags(tag_id, tags(id, name)), card_counters(comment_count, last_comment_at)')
      .eq('board_id', boardId)
      .in('id', ids),
    supabase.from('card_assignees').select('card_id, user_id').in('card_id', ids),
  ]);
  if (cardsRes.error) throw new Error(cardsRes.error.message);
  // Throw-on-error like snapshot(): a transient failure of the assignee
  // query must not fold silently-wrong stats — the throw ends the
  // generator, live() reconnects, and the reconnect's fresh full
  // snapshot restores truth in ~1s instead of waiting for a resync.
  if (assigneesRes.error) throw new Error(assigneesRes.error.message);
  const assigneeMap = new Map<string, string[]>();
  for (const row of (assigneesRes.data ?? []) as { card_id: string; user_id: string }[]) {
    const list = assigneeMap.get(row.card_id) ?? [];
    list.push(row.user_id);
    assigneeMap.set(row.card_id, list);
  }
  return (
    (cardsRes.data ?? []) as unknown as (CardRow & {
      card_tags?: { tag_id: string; tags: { id: string; name: string } | null }[];
      card_counters?:
        | { comment_count: number; last_comment_at: string | null }
        | { comment_count: number; last_comment_at: string | null }[]
        | null;
    })[]
  ).map((card) => {
    const counter = Array.isArray(card.card_counters) ? card.card_counters[0] : card.card_counters;
    const { card_tags: links, card_counters: _counter, ...row } = card;
    return {
      ...row,
      comment_count: Number(counter?.comment_count ?? 0),
      last_comment_at: counter?.last_comment_at ?? null,
      assignees: assigneeMap.get(card.id) ?? [],
      tags: (links ?? [])
        .map((link) => link.tags)
        .filter((tag): tag is { id: string; name: string } => tag !== null)
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
}

const EMPTY_BOARD: BoardSummary = {
  id: '',
  access_delegation: false,
  name: '',
  owner_id: '',
  workspace_id: null,
  created_at: '',
  updated_at: '',
  client_op: null,
  description: '',
  retired_at: null,
  retired_by: null,
};
