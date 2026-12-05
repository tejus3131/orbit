// Board presence + drag broadcast: ephemeral multi-user signals that never
// touch the database (Excalidraw's split: durable state in storage,
// ephemeral signals over the relay). Presence shows who's viewing the
// board; broadcast carries "this card is being dragged" ghosts so you see
// movement before the drop commits server-side.
import { createEffect, createSignal, onCleanup } from 'solid-js';

import { browserClient, realtimeAuthToken } from './supabase-client';
import {
  createVersionedChannel,
  type VersionedChannel,
  type VersionedChannelClient,
  type VersionedChannelOverrides,
} from './rt/versioned-channel';
import type { MeProfile } from './auth';
import type { BoardOp, BoardOpFail } from './board-ops';
export interface PresenceUser {
  userId: string;
  name: string;
  avatarUrl: string | null;
}

export interface RemoteDrag {
  cardId: string;
  name: string;
  /** The dragged card's height — peers' ghosts open exactly that much space. */
  height?: number | null;
  /** The hover slot the mover currently points at (the peer ghost). */
  listId?: string | null;
  index?: number | null;
}

export function createBoardPresence(
  boardId: string,
  me: () => MeProfile | null,
  onOp?: (op: BoardOp | BoardOpFail) => void,
  overrides?: VersionedChannelOverrides,
) {
  const [others, setOthers] = createSignal<PresenceUser[]>([]);
  const [remoteDrag, setRemoteDrag] = createSignal<RemoteDrag | null>(null);

  let vc: VersionedChannel | null = null;
  /** The renewable drag-ghost expiry — re-armed by every drag broadcast. */
  let dragExpiry: ReturnType<typeof setTimeout> | null = null;
  // Subscribe once the signed-in profile resolves (the async model holds
  // the effect until then; signed-out boards never subscribe). The join
  // is PRIVATE and VERSIONED (#284b): the topic name carries the current
  // presence version (realtime_topic_versions, RLS-scoped) and the join
  // is authorized against realtime.messages RLS at join (migration 0102,
  // grammar 0136) — a board member joins at the current version, anyone
  // else (or a stale version) is refused and the page simply runs
  // without presence. The rotation poll re-reads the version and
  // rejoins under the new name when an access removal rotated it.
  createEffect(
    () => ({ profile: me(), enabled: !!browserClient() }),
    ({ profile, enabled }) => {
      if (!profile || !enabled || vc) return;
      const client = overrides?.client ?? (browserClient() as unknown as VersionedChannelClient);
      if (!client) return;
      vc = createVersionedChannel({
        scope: 'presence',
        id: boardId,
        config: { presence: { key: profile.id } },
        wire: (self) => {
          self
            .on('presence', { event: 'sync' }, () => {
              const state = self.presenceState<Record<string, unknown>>();
              const users: PresenceUser[] = [];
              for (const [key, metas] of Object.entries(state)) {
                if (key === profile.id) continue;
                const meta = metas[metas.length - 1] as Partial<PresenceUser>;
                users.push({
                  userId: key,
                  name: meta?.name ?? 'Someone',
                  avatarUrl: meta?.avatarUrl ?? null,
                });
              }
              setOthers(users);
            })
            .on('broadcast', { event: 'drag' }, ({ payload }) => {
              const data = payload as RemoteDrag | null;
              // One RENEWABLE timer per drag, not one per broadcast: every
              // message (hover, heartbeat) re-arms the same window, so a live
              // drag never expires mid-flight — the ghost dies only when the
              // drag goes silent (lost dragend, closed tab).
              if (dragExpiry) {
                clearTimeout(dragExpiry);
                dragExpiry = null;
              }
              if (!data || data.cardId === '') {
                setRemoteDrag(null);
              } else if (data.cardId) {
                setRemoteDrag(data);
                dragExpiry = setTimeout(() => setRemoteDrag(null), 4000);
              }
            })
            // Provisional ops: another viewer changed something — apply it as a
            // prediction now; the durable echo reconciles it. The fail relay
            // drops the prediction when the author's write didn't land.
            .on('broadcast', { event: 'op' }, ({ payload }) => {
              const op = payload as BoardOp | null;
              if (op?.opId) onOp?.(op);
            })
            .on('broadcast', { event: 'op-fail' }, ({ payload }) => {
              const fail = payload as BoardOpFail | null;
              if (fail?.opId) onOp?.(fail);
            });
        },
        client,
        authToken:
          overrides?.authToken ??
          (() => realtimeAuthToken(browserClient() as Parameters<typeof realtimeAuthToken>[0])),
        readVersion: overrides?.readVersion,
        onSubscribed: (self) => {
          // Presence starts tracking only once an incarnation is live;
          // every post-rotate incarnation re-tracks.
          void self.track({
            name: profile.display_name || profile.email.split('@')[0],
            avatarUrl: profile.avatar_url,
          });
        },
        probeAccess: overrides?.probeAccess,
        pollMs: overrides?.pollMs,
        logContext: 'board presence',
      });
      vc.start();
    },
  );

  /** Broadcast a drag-in-progress ghost (null cardId ends it). */
  const broadcastDrag = (cardId: string | null, name: string, height?: number | null) => {
    void vc?.current()?.send({
      type: 'broadcast',
      event: 'drag',
      payload: { cardId: cardId ?? '', name, height: height ?? null },
    });
  };

  /** Broadcast the mover's hover slot — peers see the ghost move live. */
  const broadcastDragHover = (
    cardId: string | null,
    name: string,
    height?: number | null,
    listId?: string | null,
    index?: number | null,
  ) => {
    if (!cardId) return;
    void vc?.current()?.send({
      type: 'broadcast',
      event: 'drag',
      payload: {
        cardId,
        name,
        height: height ?? null,
        listId: listId ?? '',
        index: index ?? -1,
      },
    });
  };

  /** Relay an op to the other viewers (provisional application on arrival;
   *  the durable echo remains the source of truth). */
  const broadcastOp = (op: BoardOp) => {
    void vc?.current()?.send({ type: 'broadcast', event: 'op', payload: op });
  };

  /** Tell the other viewers the write failed: drop the prediction. */
  const broadcastOpFail = (opId: string) => {
    void vc?.current()?.send({ type: 'broadcast', event: 'op-fail', payload: { opId } });
  };

  onCleanup(() => {
    if (dragExpiry) clearTimeout(dragExpiry);
    vc?.stop();
  });

  return { others, remoteDrag, broadcastDrag, broadcastDragHover, broadcastOp, broadcastOpFail };
}

/** An avatar: the image when present, otherwise initials on a color. */
export function presenceColor(userId: string): string {
  const palette = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#06b6d4', '#8b5cf6'];
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}
