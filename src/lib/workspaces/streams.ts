// The workspace layer's live producers: the per-viewer workspace stream
// (the members/settings page's source) and the app-wide membership watch.
// Same contract as boardStream — per-viewer producer under the caller's
// JWT, RLS decides visibility.
import { live } from '@solidjs/web/server-functions';

import { createSupabaseRequestClient } from '../../server/supabase';
import { requireUser } from '../require-user';
import { producerControls } from '../boards';
import { logError } from '../logger';
import { inFilterChunks, scopeAfterWake } from '../realtime-scopes';
import { loadWorkspaceDetail } from './queries';
import type { WorkspaceDetail } from './types';

/**
 * The workspace page as a live source: first the current detail, then a
 * fresh one on every membership/invite/access/board change. Same contract
 * as boardStream — per-viewer producer under the caller's JWT, RLS
 * decides visibility (non-admins simply see no pending invites).
 */
export const workspaceStream = live(async function* (
  workspaceId: string,
): AsyncGenerator<WorkspaceDetail> {
  'use server';
  const supabase = createSupabaseRequestClient();

  // An empty/unknown key (a board page before its snapshot lands) has no
  // workspace to watch — end quietly instead of binding uuid filters to
  // '' (a hard realtime error, and noise in every log).
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return;

  // Session must be resident before the channel connects (the boardStream
  // lesson): the local gate's getClaims loads it — no Auth round trip on
  // every workspace open.
  const user = await requireUser(supabase);
  if (!user) throw new Error('Sign in to view this workspace');

  const control = producerControls();

  const channel = supabase
    .channel(`ws-delta:${workspaceId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'workspace_members',
        filter: `workspace_id=eq.${workspaceId}`,
      },
      control.onChanged,
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'workspace_invites',
        filter: `workspace_id=eq.${workspaceId}`,
      },
      control.onChanged,
    )
    // Access overrides, team rosters and team grants reshape the
    // management surface: 0095 denormalized the board's (or team's)
    // workspace onto these tables, so the binding scopes to this
    // workspace — and the DELETE events (a revoke, a member removed)
    // still evaluate because all three run REPLICA IDENTITY FULL.
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'board_access',
        filter: `workspace_id=eq.${workspaceId}`,
      },
      control.onChanged,
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'workspaces', filter: `id=eq.${workspaceId}` },
      control.onChanged,
    )
    // The workspace's tag vocabulary joins reshuffle every tag picker —
    // but only CREATION wakes the stream (J6, #243): a rename's UPDATE
    // rides the workspace relay as a targeted `tag-changed` op into the
    // entity store and the detail draft, so the one-row change never
    // re-runs this full read (the canonical test's zero-refetch bar).
    // Tags are never deleted (0067), so INSERTs are the whole remaining
    // story for the snapshot's vocabulary.
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'tags',
        filter: `workspace_id=eq.${workspaceId}`,
      },
      control.onChanged,
    )
    // Teams re-shape the management surface live.
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'teams', filter: `workspace_id=eq.${workspaceId}` },
      control.onChanged,
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'team_members',
        filter: `workspace_id=eq.${workspaceId}`,
      },
      control.onChanged,
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'board_team_access',
        filter: `workspace_id=eq.${workspaceId}`,
      },
      control.onChanged,
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'boards', filter: `workspace_id=eq.${workspaceId}` },
      control.onChanged,
    )
    // A rejected binding surfaces only as a `system` error after the join
    // reply — log it loudly (see boardStream's hard-won lesson).
    .on('system', {}, (payload: { status?: string; message?: string }) => {
      if (payload?.status === 'error') {
        logError('workspaceStream', 'realtime_system_error');
      }
    })
    .subscribe((status, err) => {
      if (err) logError('workspaceStream', 'channel_error', err);
      if (status === 'CHANNEL_ERROR') logError('workspaceStream', 'channel_error');
      if (status === 'TIMED_OUT') logError('workspaceStream', 'channel_timed_out');
    });

  try {
    const first = await loadWorkspaceDetail(supabase, workspaceId);
    // The caller's membership can vanish (removed, left) — the stream
    // ends and the UI shows the not-a-member state via the engine's
    // refresh/merge of a null snapshot.
    if (!first) return;
    yield first;
    while (true) {
      if (!control.pending) {
        await new Promise<void>((resolve) => {
          control.wake = resolve;
        });
      }
      if (control.dead) return;
      control.pending = false;
      await new Promise((resolve) => setTimeout(resolve, 120));
      if (!control.pending) {
        const next = await loadWorkspaceDetail(supabase, workspaceId);
        if (!next) return; // no longer a member — the stream ends
        yield next;
      }
    }
  } finally {
    void supabase.removeChannel(channel);
  }
});

/** Watches MY membership rows and the workspaces I belong to: when a
 *  membership vanishes (removed, left, or the workspace was deleted — the
 *  cascade deletes memberships), when one of my roles changes (promoted
 *  or demoted — the connection page's permission caps depend on it), or
 *  when a workspace I'm in changes policy (board_creation), every page
 *  hears about it and revalidates. One yield per change; the client
 *  decides what to do.
 *
 *  Every binding is scoped (card #126): the membership rows on my own
 *  user id, the workspace policy rows on an `in` list of my workspaces
 *  (chunked — bindings are fixed at subscribe time, so the channel
 *  rebuilds whenever the set changes; my own membership bindings are
 *  what fire on the join/leave, and the revalidation the yield triggers
 *  reads the new workspace's policy fresh either way). */
export const myMembershipWatch = live(async function* (): AsyncGenerator<'removed' | 'changed'> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return;
  const control = producerControls();
  let removed = false;
  const myWorkspaceIds = async (): Promise<string[]> => {
    const { data, error } = await supabase
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', user.id);
    // Throwing — not `data ?? []` — is the contract (see boardsStream):
    // a transient failure must never rebuild this channel with NO
    // workspace bindings, which would silently stop policy changes from
    // arriving.
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => row.workspace_id as string);
  };
  const subscribe = (workspaceIds: string[]) => {
    let channel = supabase.channel(`my-memberships:${user.id}`);
    channel = channel
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'workspace_members',
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          // The DELETE payload carries the row's key columns.
          const old = payload.old as { workspace_id?: string } | null;
          if (old?.workspace_id) {
            removed = true;
            control.onChanged();
          }
        },
      )
      // Role changes: a promotion/demotion reshapes what the permission
      // picker may offer — the connection page must re-read its caps.
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'workspace_members',
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const record = payload as { old?: { role?: string }; new?: { role?: string } };
          // Only actual role changes matter (no-op updates are noise).
          if (record.old?.role !== record.new?.role) control.onChanged();
        },
      )
      // New membership: the org becomes grantable on the consent and
      // connection pages.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'workspace_members',
          filter: `user_id=eq.${user.id}`,
        },
        () => control.onChanged(),
      );
    for (const filter of inFilterChunks('id', workspaceIds)) {
      channel = channel.on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'workspaces', filter },
        () => control.onChanged(),
      );
    }
    return channel
      .on('system', {}, (payload: { status?: string; message?: string }) => {
        if (payload?.status === 'error') {
          logError('myMembershipWatch', 'realtime_system_error');
        }
      })
      .subscribe();
  };
  let scopeIds = await myWorkspaceIds();
  let channel = subscribe(scopeIds);
  try {
    while (true) {
      await new Promise<void>((resolve) => {
        control.wake = resolve;
      });
      if (control.dead) return;
      // A beat of quiet: a workspace delete cascades one membership per
      // member, and revalidating once is enough.
      await new Promise((resolve) => setTimeout(resolve, 200));
      yield removed ? 'removed' : 'changed';
      removed = false;
      // The yield's own event may have changed the workspace set —
      // rebind before sleeping so a newly joined workspace's policy
      // changes are heard from here on. A failed re-read keeps the
      // previous scope — never an empty rebuild.
      const next = await scopeAfterWake(scopeIds, myWorkspaceIds());
      const changed = next.length !== scopeIds.length || next.some((id) => !scopeIds.includes(id));
      if (changed) {
        await supabase.removeChannel(channel);
        scopeIds = next;
        channel = subscribe(scopeIds);
      }
    }
  } finally {
    void supabase.removeChannel(channel);
  }
});
