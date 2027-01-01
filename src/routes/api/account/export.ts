// The data-rights export: a machine-readable copy of everything the
// account owns (GDPR Art. 15/20 — access + portability). One API route,
// the request-scoped client only (RLS decides what the caller sees —
// the export can never exceed the account's own reach; the one definer
// read, the lists RPC 0124, is scope-pinned to the same reach), streamed
// as a JSON download.
import type { APIHandler, APIEvent } from 'filesystem-routing/api';

import { createSupabaseRequestClient } from '../../../server/supabase';
import { requireFreshUser } from '../../../lib/require-user';

export const GET: APIHandler = async (event: APIEvent) => {
  const supabase = createSupabaseRequestClient();
  // Sensitive (data export): verified against Supabase Auth so a revoked
  // session is refused at once; email and created_at come from the Auth
  // user object, which claims don't faithfully carry (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) {
    return new Response(JSON.stringify({ error: 'Sign in first' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }

  // Profile (own row — RLS).
  const { data: profile } = await supabase
    .from('accounts')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  // What they agreed to, and when (0175, ADR-0044).
  const { data: consents } = await supabase
    .from('account_consents')
    .select('*')
    .eq('account_id', user.id)
    .maybeSingle();

  // Memberships + the workspaces they point at (RLS shows peers' rows —
  // filter to the caller's own, the same rule every roster read applies).
  const { data: memberships } = await supabase
    .from('workspace_members')
    .select('workspace_id, role, created_at')
    .eq('user_id', user.id);
  const workspaceIds = ((memberships ?? []) as { workspace_id: string }[]).map(
    (m) => m.workspace_id,
  );
  const { data: workspaces } =
    workspaceIds.length > 0
      ? await supabase.from('workspaces').select('*').in('id', workspaceIds)
      : { data: [] };

  // Boards in those workspaces (RLS: only boards the caller can see).
  const { data: boards } =
    workspaceIds.length > 0
      ? await supabase.from('boards').select('*').in('workspace_id', workspaceIds)
      : { data: [] };
  const boardIds = ((boards ?? []) as { id: string }[]).map((b) => b.id);

  // Lists via the definer RPC (0124, card #225): the lists SELECT
  // policy (0115) hides soft-deleted rows from the request-scoped
  // client, and the export must include them — cards keep their
  // list_id references. The RPC's scope is pinned to the JWT subject
  // (user_board_access), so the export still never exceeds the
  // account's own reach. Cards of those boards stay a plain RLS read
  // (a deletion never hides a card).
  const { data: lists } = await supabase.rpc('account_export_lists');
  const { data: cards } =
    boardIds.length > 0
      ? await supabase.from('cards').select('*').in('board_id', boardIds)
      : { data: [] };

  // Content names people by their team in the workspace; the export
  // carries those names so the ids resolve.
  const { data: people } =
    workspaceIds.length > 0
      ? await supabase
          .from('teams')
          .select('id, workspace_id, name, account_id')
          .eq('kind', 'person')
          .in('workspace_id', workspaceIds)
      : { data: [] };

  const payload = {
    exported_at: new Date().toISOString(),
    format: 'orbit-export/1',
    account: {
      id: user.id,
      email: user.email,
      created_at: user.created_at,
      profile,
      consents,
    },
    workspaces,
    memberships,
    people,
    boards,
    lists,
    cards,
  };

  const date = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      'content-type': 'application/json',
      'content-disposition': `attachment; filename="orbit-export-${date}.json"`,
      'cache-control': 'no-store',
    },
  });
};
