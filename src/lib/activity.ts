// Home's two reads (ADR-0036): the caller's open cards across every
// workspace, and what happened lately in one. RLS scopes every row.
import { createSupabaseRequestClient } from '../server/supabase';
import { AuthRequiredError } from './auth-required';
import type { CardQuestion } from './card-links';
import { offlineRead } from './offline-query';
import { requireUser } from './require-user';

export type MyCard = {
  id: string;
  number: number | null;
  title: string;
  priority: string | null;
  board_id: string;
  board_name: string;
};

/** An open card that waits for the reader (0161). */
export type WaitingRow = MyCard & {
  status_line: string;
  questions: CardQuestion[];
  can_edit: boolean;
};

export type ActivityLine = {
  id: number;
  kind: string;
  actorId: string | null;
  actor: string | null;
  agent: boolean;
  /** Done by the reader's own agent: their own hand is left out. */
  mine: boolean;
  at: string;
  board_id: string | null;
  board_name: string | null;
  card_id: string | null;
  card_number: number | null;
  card_title: string | null;
  /** The list a card moved to. */
  to: string | null;
  /** The person who joined or left. */
  subject: string | null;
};

const LIMIT = 30;
export const ACTIVITY_PAGE = 60;

/** The kinds "Around you" can put into words (components/home/feed.ts).
 *  Anything else, mentions and role notices included, stays out. */
export const FEED_KINDS = [
  'created',
  'moved',
  'renamed',
  'priority',
  'tags',
  'assignees',
  'description',
  'resolved',
  'unresolved',
  'board.created',
  'board.renamed',
  'board.retired',
  'board.revived',
  'list.created',
  'list.deleted',
  'comment.created',
  'chat.message',
  'member_joined',
  'member_left',
];
export async function readMyCards(): Promise<MyCard[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  const { data: people } = await supabase
    .from('teams')
    .select('id')
    .eq('kind', 'person')
    .eq('account_id', user.id);
  const ids = (people ?? []).map((team) => team.id as string);
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from('cards')
    .select(
      'id, number, title, priority, updated_at, card_assignees!inner(team_id), boards!inner(id, name, retired_at)',
    )
    .in('card_assignees.team_id', ids)
    .is('resolved_at', null)
    .is('boards.retired_at', null)
    .order('updated_at', { ascending: false })
    .limit(LIMIT);
  if (error) throw new Error(error.message);
  const rank: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
  return (data ?? [])
    .map((row) => {
      const board = row.boards as unknown as { id: string; name: string };
      return {
        id: row.id as string,
        number: row.number as number | null,
        title: row.title as string,
        priority: row.priority as string | null,
        board_id: board.id,
        board_name: board.name,
      };
    })
    .sort((a, b) => (rank[a.priority ?? ''] ?? 4) - (rank[b.priority ?? ''] ?? 4));
}

export async function readWaitingCards(): Promise<WaitingRow[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!(await requireUser(supabase))) throw new AuthRequiredError();
  const { data, error } = await supabase.rpc('my_waiting_cards');
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as WaitingRow[];
}

export async function readWorkspaceActivity(
  workspaceId: string,
  before?: number,
): Promise<ActivityLine[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return [];
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  const { data: own } = await supabase
    .from('teams')
    .select('id')
    .eq('kind', 'person')
    .eq('account_id', user.id)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  const me = (own?.id as string | undefined) ?? null;
  let query = supabase
    .from('events')
    .select('id, kind, actor_id, subject, agent, created_at, board_id, card_id, detail')
    .eq('workspace_id', workspaceId)
    // What happened, not what each person was told about it.
    .in('audience', ['board', 'workspace'])
    .in('kind', FEED_KINDS)
    .order('id', { ascending: false })
    .limit(ACTIVITY_PAGE);
  // You know what you did; you did not see what your agent did.
  if (me) query = query.or(`actor_id.is.null,actor_id.neq.${me},agent.is.true`);
  if (Number.isSafeInteger(before)) query = query.lt('id', before!);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []).map((row) => {
    const detail = (row.detail ?? {}) as { card_id?: string; to?: unknown };
    return {
      ...row,
      // A comment names its card in the detail.
      card_id: (row.card_id as string | null) ?? detail.card_id ?? null,
      to: row.kind === 'moved' && typeof detail.to === 'string' ? detail.to : null,
    };
  });
  const ids = (values: (string | null)[]) => [...new Set(values.filter(Boolean) as string[])];
  const [people, boards, cards] = await Promise.all([
    supabase
      .from('teams')
      .select('id, name')
      .in('id', ids(rows.flatMap((row) => [row.actor_id, row.subject] as (string | null)[]))),
    supabase
      .from('boards')
      .select('id, name')
      .in('id', ids(rows.map((row) => row.board_id as string | null))),
    supabase
      .from('cards')
      .select('id, number, title')
      .in('id', ids(rows.map((row) => row.card_id))),
  ]);
  const name = new Map((people.data ?? []).map((t) => [t.id as string, t.name as string]));
  const board = new Map((boards.data ?? []).map((b) => [b.id as string, b.name as string]));
  const card = new Map((cards.data ?? []).map((c) => [c.id as string, c]));
  return rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind as string,
    actorId: row.actor_id as string | null,
    actor: name.get(row.actor_id as string) ?? null,
    agent: !!row.agent,
    mine: !!me && row.actor_id === me,
    at: row.created_at as string,
    board_id: row.board_id as string | null,
    board_name: board.get(row.board_id as string) ?? null,
    card_id: row.card_id,
    card_number: (card.get(row.card_id!)?.number as number | null) ?? null,
    card_title: (card.get(row.card_id!)?.title as string | undefined) ?? null,
    to: row.to,
    subject: name.get(row.subject as string) ?? null,
  }));
}

export const myCards = () => offlineRead<MyCard[]>('my-cards', () => readMyCards(), []);
export const waitingCards = () =>
  offlineRead<WaitingRow[]>('waiting-cards', () => readWaitingCards(), []);
/** `onLive` gets the server's answer when it comes, late or not. */
export const workspaceActivity = (workspaceId: string, onLive?: (lines: ActivityLine[]) => void) =>
  offlineRead<ActivityLine[]>(
    // A new key: saved copies of the old shape are not read.
    `feed:${workspaceId}`,
    () =>
      readWorkspaceActivity(workspaceId).then((lines) => {
        onLive?.(lines);
        return lines;
      }),
    [],
  );

/** Whether anyone has added a card yet: the first steps go once one has. */
export async function readHasCards(workspaceId: string): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return true;
  if (!(await requireUser(supabase))) throw new AuthRequiredError();
  const { data, error } = await supabase
    .from('events')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('kind', 'created')
    .limit(1);
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

export const hasCards = (workspaceId: string) =>
  offlineRead<boolean>(`has-cards:${workspaceId}`, () => readHasCards(workspaceId), true);

/** The pages further back: online only, so nothing is saved. */
export const olderActivity = (workspaceId: string, before: number) =>
  readWorkspaceActivity(workspaceId, before);

export type Visit = { boardId: string; at: number };

const CHANGES_READ = 500;

/** How much happened on each board since your visit, your own hand left out.
 *  The boards themselves are live in the app; only the counts are read. */
export async function readBoardChanges(visits: Visit[]): Promise<Record<string, number>> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const asked = (Array.isArray(visits) ? visits : [])
    .filter((v) => /^[0-9a-f-]{36}$/i.test(v?.boardId) && Number.isFinite(v.at))
    .slice(0, 6);
  if (asked.length === 0) return {};
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  const since = new Date(Math.min(...asked.map((v) => v.at))).toISOString();
  const [people, events] = await Promise.all([
    supabase.from('teams').select('id').eq('kind', 'person').eq('account_id', user.id),
    supabase
      .from('events')
      .select('board_id, actor_id, agent, created_at')
      .in(
        'board_id',
        asked.map((v) => v.boardId),
      )
      .eq('audience', 'board')
      .in('kind', FEED_KINDS)
      .gt('created_at', since)
      .order('created_at', { ascending: false })
      .limit(CHANGES_READ),
  ]);
  if (people.error) throw new Error(people.error.message);
  if (events.error) throw new Error(events.error.message);
  const mine = new Set((people.data ?? []).map((team) => team.id as string));
  return Object.fromEntries(
    asked.map(({ boardId, at }) => [
      boardId,
      (events.data ?? []).filter(
        (e) =>
          e.board_id === boardId &&
          Date.parse(e.created_at as string) > at &&
          (e.agent || !mine.has(e.actor_id as string)),
      ).length,
    ]),
  );
}

export const boardChanges = (visits: Visit[]) =>
  visits.length === 0
    ? Promise.resolve<Record<string, number>>({})
    : offlineRead<Record<string, number>>('board-changes', () => readBoardChanges(visits), {});
