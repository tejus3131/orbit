// Home's two reads (ADR-0036): the caller's open cards across every
// workspace, and what happened lately in one. RLS scopes every row.
import { createSupabaseRequestClient } from '../server/supabase';
import { AuthRequiredError } from './auth-required';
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

export type ActivityLine = {
  id: number;
  kind: string;
  actor: string | null;
  agent: boolean;
  at: string;
  board_id: string | null;
  board_name: string | null;
  card_id: string | null;
  card_title: string | null;
};

const LIMIT = 30;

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

export async function readWorkspaceActivity(workspaceId: string): Promise<ActivityLine[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return [];
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  const { data, error } = await supabase
    .from('events')
    .select('id, kind, actor_id, agent, created_at, board_id, card_id, boards(name), cards(title)')
    .eq('workspace_id', workspaceId)
    // What happened, not what each person was told about it.
    .in('audience', ['board', 'workspace'])
    .order('id', { ascending: false })
    .limit(LIMIT);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const actors = [...new Set(rows.flatMap((row) => (row.actor_id ? [row.actor_id] : [])))];
  const names = new Map<string, string>();
  if (actors.length > 0) {
    const { data: teams } = await supabase.from('teams').select('id, name').in('id', actors);
    for (const team of teams ?? []) names.set(team.id as string, team.name as string);
  }
  return rows.map((row) => ({
    id: row.id as number,
    kind: row.kind as string,
    actor: row.actor_id ? (names.get(row.actor_id as string) ?? null) : null,
    agent: !!row.agent,
    at: row.created_at as string,
    board_id: row.board_id as string | null,
    board_name: (row.boards as unknown as { name: string } | null)?.name ?? null,
    card_id: row.card_id as string | null,
    card_title: (row.cards as unknown as { title: string } | null)?.title ?? null,
  }));
}

export const myCards = () => offlineRead<MyCard[]>('my-cards', () => readMyCards(), []);
export const workspaceActivity = (workspaceId: string) =>
  offlineRead<ActivityLine[]>(
    `activity:${workspaceId}`,
    () => readWorkspaceActivity(workspaceId),
    [],
  );

const PHRASES: Record<string, string> = {
  created: 'added',
  resolved: 'finished',
  unresolved: 'reopened',
  moved: 'moved',
  renamed: 'renamed',
  priority: 'set the priority of',
  tags: 'tagged',
  assignees: 'changed who is on',
  description: 'described',
  mentioned: 'mentioned',
};

/** "Asha finished Ship the beta". */
export function activitySentence(line: ActivityLine): string {
  const who = line.actor ?? 'Someone';
  const what = line.card_title ?? line.board_name ?? 'the workspace';
  const verb = PHRASES[line.kind] ?? `${line.kind.replaceAll('_', ' ')}:`;
  return `${who}${line.agent ? ' (agent)' : ''} ${verb} ${what}`;
}
