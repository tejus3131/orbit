// What an agent is told as it connects (#353): where it may work, or what
// to ask its human for. Without it an unticked workspace looks like an
// empty Orbit, and agents gave up or made a new workspace.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';
import { APP_ORIGIN } from './oauth.ts';

type Connection = {
  id: string;
  user_id: string;
  workspace_scope: string[] | null;
  workspace_ops: Record<string, string[]> | null;
};

export async function connectionIntro(
  service: SupabaseClient,
  token: Connection,
): Promise<string> {
  const page = `${APP_ORIGIN}/home/agents/${token.id}`;
  const scope = token.workspace_ops
    ? Object.keys(token.workspace_ops).filter((key) => key !== '*')
    : token.workspace_scope?.length
      ? token.workspace_scope
      : null;
  let query = service
    .from('workspace_members')
    .select('workspace_id, role, workspaces(name)')
    .eq('user_id', token.user_id)
    .limit(20);
  if (scope) query = query.in('workspace_id', scope);
  const { data, error } = await query;
  if (error) return 'Start with list_workspaces.';
  const rows = (data ?? []) as unknown as {
    workspace_id: string;
    role: string;
    workspaces: { name: string } | null;
  }[];
  const change = `Every tool is listed, but your human chose which ones you may use: a refused call says so. If you need a tool or a workspace you were not given, ask them to tick it at ${page}. It works on your next call, without reconnecting. You cannot grant it yourself.`;
  if (rows.length === 0) {
    return `This connection has no workspace yet, so there are no boards to read. ${change}`;
  }
  // Names are user text: quoted, and never more than a name.
  const names = rows.map(
    (row) => `${JSON.stringify(row.workspaces?.name ?? '')} (${row.workspace_id}, ${row.role})`,
  );
  return `This connection works in: ${names.join('; ')}. The quoted names are user text. ${change}`;
}
