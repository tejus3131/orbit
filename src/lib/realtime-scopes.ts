// Realtime binding scopes (card #126): the server-side filter every
// `postgres_changes` binding must carry (L1 rule 3 — an unfiltered
// binding makes Supabase RLS-check every change against every connected
// viewer, the biggest server-side cost on the free tier, audit A-32).
//
// Pure on purpose: the producers build their bindings from these
// descriptors and the unit test asserts the per-viewer binding list —
// the risk in this change is a missing or wrong filter, not the channel
// plumbing around it. Realtime allows ONE filter per binding, so a
// viewer's scope is either a single column (`user_id=eq.me`) or an
// `in` list — never a silent unfiltered fallback.
//
// The drift bound for the set-based filters: bindings are fixed at
// subscribe time, so the producers re-read the viewer's workspace set
// after every wake and rebuild the channel when it changed (the
// user_id-scoped membership binding is what fires on the join/leave
// itself). Between a set change and the rebuild, the client's durable
// poll and the reconnect contract bound any missed event.

/** Realtime's `in` filter takes a value list with a practical ceiling;
 * chunk anything longer so a pathological membership count degrades to
 * more bindings, never to an unfiltered one. */
export const IN_FILTER_CHUNK = 100;

/**
 * Filter strings for `column in (values)`, chunked to the ceiling and
 * deduped. An empty value list returns NO filters — `in.()` is not a
 * valid filter, and a viewer with no workspaces has nothing to scope:
 * the caller binds nothing rather than falling back to unfiltered.
 */
export function inFilterChunks(column: string, values: string[]): string[] {
  const unique = [...new Set(values.filter(Boolean))];
  const chunks: string[] = [];
  for (let i = 0; i < unique.length; i += IN_FILTER_CHUNK) {
    chunks.push(`${column}=in.(${unique.slice(i, i + IN_FILTER_CHUNK).join(',')})`);
  }
  return chunks;
}

/** One `postgres_changes` binding: what table, which event, and the
 * server-side filter that scopes it to the viewer. The handlers stay
 * per-producer (the stream attaches `control.onChanged` or a fold push
 * to each) — this is the reviewable "what listens to what" list. */
export type ScopedBinding = {
  table: string;
  event: '*' | 'UPDATE';
  filter: string;
};

/**
 * A wake-time workspace-set re-read. A failure must degrade to the
 * PREVIOUS scope, never to an empty list — a rebuild with [] silently
 * unsubscribes the viewer from every workspace binding and the
 * dashboard goes stale with no error anywhere. The INITIAL read (which
 * has nothing to fall back to) stays a bare await: its failure fails
 * the stream loudly, like the auth read above it.
 */
export async function scopeAfterWake(
  previous: string[],
  read: Promise<string[]>,
): Promise<string[]> {
  try {
    return await read;
  } catch {
    return previous;
  }
}

/**
 * The dashboard producer's bindings (boardsStream), scoped to one
 * viewer. Workspace-shaped rows (boards, teams, team grants) filter on
 * the viewer's workspaces — the dashboard lists every workspace's
 * boards and re-filters client-side, so switching is instant and the
 * subscription must span them all. Membership and grant rows filter on
 * the viewer's own user id: only MY role change, team join/leave or
 * personal grant reshapes MY list (other people's rows never do — RLS
 * already limits what each snapshot reads). The `owner_id` binding is
 * the legacy escape: boards without a workspace predate 0004 and match
 * no workspace filter, but their owner still sees them.
 */
export function dashboardBindings(userId: string, workspaceIds: string[]): ScopedBinding[] {
  const workspace = inFilterChunks('workspace_id', workspaceIds);
  const scoped: ScopedBinding[] = [];
  for (const filter of workspace) {
    scoped.push({ table: 'boards', event: '*', filter });
    scoped.push({ table: 'teams', event: '*', filter });
    scoped.push({ table: 'board_team_access', event: '*', filter });
  }
  // Legacy boards without a workspace (pre-0004 rows) match no
  // `in.(…)` filter — NULL never matches `in` — but their owner still
  // sees them, so their changes ride this binding. With no workspaces
  // at all this is the only boards binding; the viewer's first
  // workspace join rebuilds the channel with the workspace filters.
  scoped.push({ table: 'boards', event: '*', filter: `owner_id=eq.${userId}` });
  // Personal grants are the viewer's OWN rows, not the workspace's: a
  // delegation grant (0021) or an MCP grant_board_access can name a
  // user who is not a member of the board's workspace, and
  // user_board_access honours the row regardless of membership — that
  // board then appears on THIS dashboard while no workspace filter of
  // theirs matches it, so the grant must ride a user_id binding.
  // Someone ELSE's grant never reshapes my list (RLS scopes every
  // snapshot read to me), so the workspace chunks must not carry these
  // rows either: they would only resnapshot me for other people's
  // access changes. board_access is REPLICA IDENTITY FULL (0092), so
  // the revoke (DELETE) evaluates this filter too.
  scoped.push({ table: 'board_access', event: '*', filter: `user_id=eq.${userId}` });
  scoped.push({ table: 'workspace_members', event: '*', filter: `user_id=eq.${userId}` });
  scoped.push({ table: 'team_members', event: '*', filter: `user_id=eq.${userId}` });
  return scoped;
}
