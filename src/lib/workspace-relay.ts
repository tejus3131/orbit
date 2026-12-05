// The workspace relay channel: the same ephemeral op relay the board page
// runs (see presence.ts), scoped to a workspace. The members page, the
// dashboard and the board page (for access flips) each join it and apply
// the op kinds they know as provisional predictions; the database echo
// reconciles. Broadcasts are display hints only — never trusted as truth.
import { createEffect, onCleanup } from 'solid-js';
import type { RealtimeChannel } from '@supabase/supabase-js';

import { browserClient, realtimeAuthToken } from './supabase-client';
import { logWarn } from './logger';
import type { MeProfile } from './auth';
import type { WorkspaceOp, WorkspaceOpPayload } from './workspace-ops';
import type { WorkspaceRole } from './workspaces';
export function createWorkspaceRelay(
  workspaceId: () => string | null | undefined,
  me: () => MeProfile | null,
  onOp?: (op: WorkspaceOp | { opId: string }) => void,
) {
  let channel: RealtimeChannel | null = null;
  let client: ReturnType<typeof browserClient> = null;
  let joinedId: string | null = null;
  /** Set by onCleanup — the async join continuation checks it so a fast
   *  unmount never subscribes a removed channel. */
  let disposed = false;

  createEffect(
    () => ({ id: workspaceId(), profile: me(), enabled: !!browserClient() }),
    ({ id, profile, enabled }) => {
      if (!id || !profile || !enabled) return;
      if (channel && joinedId === id) return;
      // A workspace switch re-subscribes to the new workspace's relay.
      if (client && channel) void client.removeChannel(channel);
      client = browserClient();
      // The join is PRIVATE: membership is authorized against
      // realtime.messages RLS at join (migration 0102) — a workspace
      // member joins, anyone else is refused and the surface just runs
      // without live op hints. The token must be on the socket before
      // subscribe (realtimeAuthToken).
      const joining = client!.channel(`ws-relay-${id}`, { config: { private: true } });
      channel = joining;
      joinedId = id;
      channel
        .on('broadcast', { event: 'op' }, ({ payload }) => {
          const op = payload as WorkspaceOp | null;
          if (op?.opId) onOp?.(op);
        })
        .on('broadcast', { event: 'op-fail' }, ({ payload }) => {
          const fail = payload as { opId: string } | null;
          if (fail?.opId) onOp?.(fail);
        });
      void realtimeAuthToken(client!).then((token) => {
        // A switch or unmount while the token loaded replaced or removed
        // this channel — subscribing it (or its successor) again would throw.
        if (!token || disposed || channel !== joining) return;
        void joining.subscribe((status) => {
          if (status === 'CHANNEL_ERROR') {
            logWarn('ws relay', 'channel_refused', { workspace: id });
          }
        });
      });
    },
  );

  const broadcastOp = (op: WorkspaceOp) => {
    void channel?.send({ type: 'broadcast', event: 'op', payload: op });
  };

  const broadcastOpFail = (opId: string) => {
    void channel?.send({ type: 'broadcast', event: 'op-fail', payload: { opId } });
  };

  onCleanup(() => {
    disposed = true;
    if (client && channel) void client.removeChannel(channel);
  });

  return { broadcastOp, broadcastOpFail };
}

/** The shared one-off send behind the non-page announcements (#134): join
 *  the workspace's private relay, deliver one op, leave. Best-effort — a
 *  missed broadcast costs one durable-poll beat (~20s), nothing more. */
async function sendOneOffOp(workspaceId: string, payload: WorkspaceOpPayload): Promise<void> {
  const client = browserClient();
  if (!client) return;
  const token = await realtimeAuthToken(client);
  if (!token) return;
  const channel = client.channel(`ws-relay-${workspaceId}`, { config: { private: true } });
  const subscribed = new Promise<void>((resolve) => {
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') resolve();
    });
  });
  // Relay subscription is best-effort: the echo covers a missed announce.
  await Promise.race([subscribed, new Promise((resolve) => setTimeout(resolve, 2000))]);
  await channel.send({
    type: 'broadcast',
    event: 'op',
    payload: { opId: crypto.randomUUID(), payload },
  });
  void client.removeChannel(channel);
}

/**
 * One-off relay for a page that isn't mounted on a workspace view: the
 * invite-accept flow announces the new member to everyone already on the
 * members page. Best-effort — a missed broadcast costs one echo beat
 * (~1s), nothing more.
 */
export async function broadcastMemberJoined(
  workspaceId: string,
  member: {
    userId: string;
    role: WorkspaceRole;
    displayName: string | null;
    avatarUrl: string | null;
  },
): Promise<void> {
  await sendOneOffOp(workspaceId, {
    kind: 'member-joined',
    userId: member.userId,
    role: member.role,
    displayName: member.displayName,
    avatarUrl: member.avatarUrl,
  });
}

/**
 * One-off relay for the profile page (#134): a saved display name is
 * announced to every workspace the member belongs to, so observers'
 * rosters, @mention chips and assignee faces repaint in one frame
 * instead of waiting for their 20s durable poll. Sent AFTER the rename's
 * own write resolved (a display hint about a durable fact, never a
 * prediction). Best-effort — a missed announce costs one poll beat.
 */
export async function broadcastMemberRenamed(
  workspaceIds: readonly string[],
  member: { userId: string; displayName: string | null },
): Promise<void> {
  await Promise.all(
    workspaceIds.map((workspaceId) =>
      sendOneOffOp(workspaceId, {
        kind: 'member-renamed',
        userId: member.userId,
        displayName: member.displayName,
      }).catch(() => {}),
    ),
  );
}
