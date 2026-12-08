// The addresses that name a thing without its workspace (`/t/:team`,
// `/p/:person`) look it up. RLS answers only for people who can see it.
import { createSupabaseRequestClient } from '../../server/supabase';
import { offlineRead } from '../offline-query';
import { requireUser } from '../require-user';
import { readWorkspaceCookie } from '../workspaces/current';

export type Place = { workspaceId: string; userId: string | null };

const ID = /^[0-9a-f-]{36}$/i;

export async function readTeamPlace(teamId: string): Promise<Place | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!ID.test(teamId) || !(await requireUser(supabase))) return null;
  const { data, error } = await supabase
    .from('teams')
    .select('workspace_id, account_id')
    .eq('id', teamId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data
    ? {
        workspaceId: data.workspace_id as string,
        userId: (data.account_id as string | null) ?? null,
      }
    : null;
}

/** The person team of an account: in the current workspace when it has one
 *  there, otherwise in any workspace the caller shares with it. */
export async function readPersonOf(userId: string): Promise<string | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!ID.test(userId) || !(await requireUser(supabase))) return null;
  const { data, error } = await supabase
    .from('teams')
    .select('id, workspace_id')
    .eq('kind', 'person')
    .eq('account_id', userId);
  if (error) throw new Error(error.message);
  const current = readWorkspaceCookie();
  const rows = data ?? [];
  const here = rows.find((row) => row.workspace_id === current) ?? rows[0];
  return (here?.id as string | undefined) ?? null;
}

export const teamPlace = (teamId: string) =>
  offlineRead(`team-place:${teamId}`, () => readTeamPlace(teamId), null);
export const personOf = (userId: string) =>
  offlineRead(`person-of:${userId}`, () => readPersonOf(userId), null);
