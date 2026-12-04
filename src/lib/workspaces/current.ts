// ── current workspace (cookie-persisted choice) ────────────────────────────
// The shared server-side helpers every workspace domain module starts
// from: this device's ob_ws cookie choice, and the caller's own role in
// a workspace.
import { getRequestEvent } from '@solidjs/web';

import { createSupabaseRequestClient } from '../../server/supabase';
import { requireUser } from '../require-user';
import type { WorkspaceRole } from './types';

export function readWorkspaceCookie(): string | null {
  const header = getRequestEvent()?.request.headers.get('cookie') ?? '';
  const match = header.match(/(?:^|;\s*)ob_ws=([0-9a-f-]{36})/);
  return match?.[1] ?? null;
}

export async function myRoleIn(
  supabase: Awaited<ReturnType<typeof createSupabaseRequestClient>>,
  workspaceId: string,
): Promise<WorkspaceRole | null> {
  const user = await requireUser(supabase);
  if (!user) return null;
  // RLS shows every peer's membership row — filter to the caller's own or
  // maybeSingle() breaks the moment a second member joins.
  const { data } = await supabase
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', user.id)
    .maybeSingle();
  return (data?.role as WorkspaceRole) ?? null;
}
