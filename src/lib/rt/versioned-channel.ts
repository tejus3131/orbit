// The versioned browser-channel join (card #284 part b, ADR-0030 D5):
// the ONE place a browser joins the versioned presence/relay topics
// (`presence-board-<id>:<v>`, `ws-relay-<id>:<v>`). Presence
// (src/lib/presence.ts) and the workspace relay (src/lib/workspace-relay.ts)
// both ride it; their handlers stay theirs.
//
// The lifecycle rules mirror the data-topic transport's (src/lib/rt/
// connection.ts), restated for the ephemeral channels:
//  * Session before subscribe — the token is on the socket BEFORE the
//    private join fires (L1; realtimeAuthToken), on every incarnation.
//  * Version before join — the current version comes from
//    realtime_topic_versions (0128/0129; the RLS policy 0129 admits
//    exactly the join audience). A missing row is version 1 — the
//    coalesce default.
//  * Rotation by POLL, not by notice — 0129's rotate notice rides the
//    OLD UNVERSIONED name (0129:137-138), which a versioned client never
//    hears; the poll is the truth (A4: versions are trigger-bumped), the
//    same rule the v2 data topics run on. A changed version drops the
//    old incarnation and rejoins under the new name.
//  * Revocation — the version read is RLS-scoped: a removed member's
//    read stops returning rows. A no-row read while holding version > 1
//    means removed; at version 1 it is ambiguous (no row ever vs
//    removed), so ONE access probe (the scope's own RLS-visible row)
//    disambiguates it, at most once a minute. Either way the channel is dropped and never
//    rejoined — the server refuses the removed member's join regardless.
//  * A refused join is surfaced, never retried forever: exactly ONE
//    blind rejoin at a fresh version, then revoked-and-quiet (the old
//    `channel_refused` degrade: the surface runs without presence/relay).
import type { RealtimeChannel } from '@supabase/supabase-js';

import { logWarn } from '../logger';
import { onTopicBeat, readTopicVersions } from './topic-versions';

export type VersionedScope = 'presence' | 'relay';

export type VersionedQueryResult = { data: unknown; error: unknown };

/** The narrow client seam the module needs — the shared browserClient()
 *  satisfies it structurally; tests inject fakes. */
export type VersionedChannelClient = {
  channel(topic: string, options: { config: Record<string, unknown> }): RealtimeChannel;
  removeChannel(channel: RealtimeChannel): Promise<unknown>;
  from(table: string): {
    select(columns: string): {
      eq(
        column: string,
        value: string,
      ): {
        eq(
          column: string,
          value: string,
        ): {
          maybeSingle(): PromiseLike<VersionedQueryResult>;
        };
        maybeSingle(): PromiseLike<VersionedQueryResult>;
      };
    };
  };
};

export type VersionedChannelDeps = {
  scope: VersionedScope;
  id: string;
  /** Extra channel config on top of the mandatory `private: true` —
   *  presence carries its tracking key here. The join is ALWAYS private
   *  (realtime.messages RLS authorizes it, 0102/0136). */
  config: Record<string, unknown>;
  /** Wire this incarnation's handlers (broadcast/presence listeners)
   *  before subscribe. Called once per incarnation. */
  wire: (channel: RealtimeChannel) => void;
  client: VersionedChannelClient;
  /** Default: the caller's realtimeAuthToken — the token is on the
   *  socket before every subscribe (L1). */
  authToken: () => Promise<string | null>;
  /** The topic's current version; null = no row visible (RLS) or read
   *  error. Default: realtime_topic_versions on the injected client. */
  readVersion?: () => Promise<number | null>;
  /** Called once per incarnation on SUBSCRIBED (presence starts its
   *  tracking here). */
  onSubscribed?: (channel: RealtimeChannel) => void;
  /** Disambiguates the ambiguous no-row poll (see header). Default: the
   *  scope's own RLS-visible row — the board for presence, the
   *  workspace for the relay. */
  probeAccess?: () => Promise<boolean>;
  /** Its own rotation-poll cadence (tests). Default: the page's shared beat. */
  pollMs?: number;
  /** Surfaced once, when the channel ends refused or revoked. The
   *  surface degrades quietly — no presence faces, no live op hints. */
  onRevoked?: () => void;
  logContext: string;
};

export type VersionedChannel = {
  /** Join now and arm the rotation poll. */
  start(): void;
  /** The live incarnation, or null between incarnations / after revocation. */
  current(): RealtimeChannel | null;
  /** One rotation-poll beat (public for tests). */
  poll(): Promise<void>;
  /** Stop the poll and remove the channel (unmount, workspace switch). */
  stop(): void;
};

/** Test/embryo seams for the channel consumers — the shared
 *  browserClient() path satisfies them in production; tests inject
 *  fakes. */
export type VersionedChannelOverrides = {
  client?: VersionedChannelClient;
  authToken?: () => Promise<string | null>;
  readVersion?: () => Promise<number | null>;
  probeAccess?: () => Promise<boolean>;
  pollMs?: number;
};

/** How often a channel without a version row asks whether it still may listen. */
const PROBE_MS = 60_000;

const topicPrefix = (scope: VersionedScope): string =>
  scope === 'presence' ? 'presence-board-' : 'ws-relay-';

export const versionedTopic = (scope: VersionedScope, id: string, version: number): string =>
  `${topicPrefix(scope)}${id}:${version}`;

export function createVersionedChannel(deps: VersionedChannelDeps): VersionedChannel {
  const client = deps.client;
  let version: number | null = null;
  let channel: RealtimeChannel | null = null;
  let joining = false;
  let polling = false;
  let rejoined = false;
  let disposed = false;
  let revoked = false;
  let stopPolling: (() => void) | null = null;
  let probedAt = -Infinity;

  // 0129's read policy admits exactly the join audience; a missing row (or
  // an error — an older stack) IS version 1 at join time. At poll time null
  // means "no row visible": version 1 only if we never held a higher one
  // (the poll's revocation logic below).
  const askVersion =
    deps.readVersion ??
    (async (): Promise<number | null> => {
      const key = `${deps.scope}:${deps.id}`;
      return (await readTopicVersions(client, [key])).get(key) ?? null;
    });
  const readVersion = (): Promise<number | null> => askVersion().catch(() => null);

  const defaultProbeAccess = async (): Promise<boolean> => {
    try {
      const { data } = await client
        .from(deps.scope === 'presence' ? 'boards' : 'workspaces')
        .select('id')
        .eq('id', deps.id)
        .maybeSingle();
      return !!data;
    } catch {
      return true; // a failed probe never revokes a live member
    }
  };
  const probeAccess = deps.probeAccess ?? defaultProbeAccess;

  const dropChannel = (failed: RealtimeChannel): void => {
    if (channel !== failed) return;
    channel = null;
    void client.removeChannel(failed);
  };

  const revoke = (): void => {
    if (revoked) return;
    revoked = true;
    stopPolling?.();
    stopPolling = null;
    const live = channel;
    if (live) {
      channel = null;
      void client.removeChannel(live);
    }
    logWarn(deps.logContext, 'channel_refused');
    deps.onRevoked?.();
  };

  const joinAt = async (next: number): Promise<void> => {
    if (joining || disposed || revoked || channel) return;
    joining = true;
    try {
      // Session before subscribe (L1).
      const token = await deps.authToken();
      if (disposed || revoked || channel) return;
      if (!token) return; // signed out — the surface owns that state
      const incarnation = client.channel(versionedTopic(deps.scope, deps.id, next), {
        config: { private: true, ...deps.config },
      });
      deps.wire(incarnation);
      channel = incarnation;
      version = next;
      incarnation.subscribe((status: string) => {
        if (channel !== incarnation || disposed || revoked) return; // a rotate replaced it
        if (status === 'SUBSCRIBED') {
          rejoined = false;
          deps.onSubscribed?.(incarnation);
          return;
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          // Exactly one blind rejoin at a FRESH version (it may have
          // rotated past us); a second failure is the removed member's
          // refused join — surfaced, never retried.
          if (rejoined) {
            revoke();
            return;
          }
          rejoined = true;
          void (async () => {
            dropChannel(incarnation);
            const fresh = await readVersion();
            if (disposed || revoked || channel) return;
            if (fresh === null) {
              // The refused join's read came back empty: the removal
              // path (RLS hides the row) — unless we never held a
              // version, where one probe separates "removed" from
              // "no bump yet, just refused".
              if (version === null || version !== 1) {
                revoke();
                return;
              }
              if (!(await probeAccess())) {
                revoke();
                return;
              }
            }
            await joinAt(fresh ?? 1);
          })();
        }
      });
    } finally {
      joining = false;
    }
  };

  const poll = async (): Promise<void> => {
    if (disposed || revoked || polling || !channel || joining) return;
    polling = true;
    try {
      // A read that failed says nothing about access: the next beat asks again.
      const next = await askVersion().catch(() => undefined);
      if (next === undefined || disposed || revoked || !channel) return;
      if (next !== null && next !== version) {
        // Rotate: drop the old incarnation, rejoin under the new name.
        const old = channel;
        channel = null;
        void client.removeChannel(old);
        await joinAt(next);
        return;
      }
      if (next === null && version !== null && version !== 1) {
        revoke(); // the version row went RLS-invisible: removed
        return;
      }
      if (next === null && (version === null || version === 1)) {
        // Ambiguous: no bump ever vs. removed. One RLS probe settles it.
        // It is a request of its own, so not on every beat.
        if (Date.now() - probedAt < PROBE_MS) return;
        probedAt = Date.now();
        if (!(await probeAccess())) revoke();
      }
    } finally {
      polling = false;
    }
  };

  return {
    start(): void {
      if (disposed || revoked || stopPolling) return;
      if (deps.pollMs === undefined) stopPolling = onTopicBeat(() => void poll());
      else {
        const timer = setInterval(() => void poll(), deps.pollMs);
        stopPolling = () => clearInterval(timer);
      }
      // Version before join: the first incarnation already carries the
      // current version (the poll only ever corrects drift after it).
      void (async () => {
        const v = await readVersion();
        if (disposed || revoked) return;
        await joinAt(v ?? 1);
      })();
    },
    current: () => channel,
    poll,
    stop(): void {
      disposed = true;
      stopPolling?.();
      stopPolling = null;
      const live = channel;
      if (live) {
        channel = null;
        void client.removeChannel(live);
      }
    },
  };
}
