// The rt v2 transport module (card #288, ADR-0030): the ONE place a
// browser joins a data topic. Every board:<id>:<v>, workspace:<id>:<v>
// and user:<uid> channel on the shared browserClient() lives here —
// ref-counted (two consumers of one topic share one channel; the last
// release removes it), decoded into the EXISTING vocabulary (the board
// fold's FoldEvents and the entity store's rows — no second fold, no
// second store). Each consumer's `enabled` scope gate decides which
// topics it may hold; a refused scope creates no channel at all.
//
// Lifecycle rules, each from the ADR or the card:
//  * Session before subscribe — the token is on the socket BEFORE
//    subscribe fires (L1; realtimeAuthToken), and again on every rejoin.
//  * Version before join — the topic's current version is read from
//    realtime_topic_versions (migration 0128, RLS-scoped, the normal
//    client; a missing row is version 1, the migration's coalesce
//    default) and the channel name carries it. User topics are
//    unversioned (ADR-0030's grammar).
//  * Rotation — the durable poll calls poll(); a version change rejoins
//    under the new name. A rotate notice on the old topic may not have
//    arrived — the poll is the truth (A4: versions are trigger-bumped).
//  * A refused join is surfaced (onDenied), never silently retried: one
//    blind rejoin after a subscribed-then-errored channel, then denied.
//    A SOCKET error is not a refusal: the blocked socket fans its error
//    out per channel, and realtime-js's reconnect ladder re-subscribes
//    the channel when the network heals. Counting those as refusals
//    denied the topic permanently after two channel errors (#316).
//  * A socket drop re-establishes (supabase-js re-subscribes the
//    channel on socket reconnect); the first revision gap afterwards
//    triggers EXACTLY ONE catch-up call (the injected changesSince —
//    D4's changesSinceBoard for boards) while it is in flight.
//  * D2's five id-only entities never carry the row: the module performs
//    the ONE targeted RLS-scoped read per row, coalesced per burst
//    (three notices for one row in a burst = one read). An EMPTY read
//    answer is a fact, not a no-op (card #306): rows this transport
//    delivered before now re-read as gone means access was removed —
//    the affected scope gets its targeted resync (the catch-up seam),
//    while a genuinely-empty read (nothing ever delivered) resyncs
//    nothing. No blanket refetch (A5).
//  * Receive-only (D1/A1): nothing here ever sends on a data topic.
//    scripts/check-realtime.mjs enforces both halves.
import type { FoldEvent } from '../board-fold';
import type { BoardSummary } from '../boards';
import { browserClient, realtimeAuthToken } from '../supabase-client';
import {
  decodeRtEnvelope,
  envelopeBytes,
  envelopeToFoldEvents,
  type RtEntity,
  type RtEnvelope,
  type RtNoticeEntity,
  type RtOp,
  type RtTopicKind,
  type TagNameOf,
} from './envelope';
import { recordDecodeMiss, recordEvent, recordJoin } from './metrics';

/** The topic grammar (ADR-0030): board/workspace topics carry the version
 *  suffix; user topics are unversioned. */
export function dataTopic(scope: RtScope, version: number): string {
  return scope.kind === 'user' ? `user:${scope.id}` : `${scope.kind}:${scope.id}:${version}`;
}

/** A data topic's identity: kind + id, without the version. */
export type RtScope = { kind: RtTopicKind; id: string };

/** The versionless key a scope lives under (the readVersions seam's key). */
const scopeKey = (scope: RtScope): string => `${scope.kind}:${scope.id}`;

export type RtRowEvent = {
  entity: RtEntity;
  id: string;
  op: RtOp;
  /** The full row — either the envelope's own (the workspace-side data
   *  plane) or the targeted read's result for a D2 notice (null: the row
   *  is gone or RLS-invisible for this viewer). */
  row: Record<string, unknown> | null;
  /** The topic kind the event arrived on (card #292): the dashboard's
   *  fold routes a workspace_member row by its topic — the workspace
   *  topic's full roster row it ignores, the personal topic's id-only
   *  membership notice is MY membership changing. The transport always
   *  sets it; optional for test fakes. */
  topicKind?: RtTopicKind;
};

/** The narrow client seam the module needs — the shared browserClient()
 *  satisfies it structurally; tests inject fakes. */
export type RtChannelLike = {
  on(
    event: string,
    filter: { event: string },
    handler: (message: { payload: unknown }) => void,
  ): unknown;
  subscribe(callback: (status: string, err?: unknown) => void): unknown;
};

export type RtQueryResult = { data: unknown; error: unknown };

export type RtClientLike = {
  channel(topic: string, options: { config: { private: true } }): RtChannelLike;
  removeChannel(channel: RtChannelLike): Promise<unknown>;
  from(table: string): {
    select(columns: string): {
      eq(
        column: string,
        value: string,
      ): {
        maybeSingle(): PromiseLike<RtQueryResult>;
        then<T>(onfulfilled: (value: RtQueryResult) => T): PromiseLike<T>;
      };
      in(column: string, values: string[]): PromiseLike<RtQueryResult>;
    };
  };
  realtime?: { setAuth(token: string): void };
  auth?: {
    onAuthStateChange(
      callback: (event: string, session: { access_token?: string } | null) => void,
    ): {
      data?: { unsubscribe?: () => void };
    };
  };
};

export type RtTransportOptions = {
  /** The consumer's scope gate. False = this transport does not hold the
   *  scope: no channel, no version read, no notice read — nothing. */
  enabled: (scope: RtScope) => boolean;
  /** The board fold's events (the existing FoldEvent vocabulary). */
  onFoldEvents: (events: FoldEvent[]) => void;
  /** Full workspace-side rows for the entity store's writers, and each
   *  coalesced notice's targeted read result. */
  onRows: (rows: RtRowEvent[]) => void;
  /** The D6 feed-changed notice: id-less, no read — the cached feed
   *  window may be stale; the existing debounced read answers it. */
  onFeedChanged?: () => void;
  /** The consumer's OWN notice handling: when provided, D2's id-only
   *  notices are delivered here per burst INSTEAD of the generic
   *  targeted single-row read. The inbox is the designed consumer —
   *  ADR-0030 D2 names its joined re-read (getMyInbox's display shape)
   *  THE targeted read for notifications, so the transport's generic
   *  read would be dead weight, not the A5 exception. */
  onNotices?: (
    notices: ReadonlyArray<{
      entity: RtNoticeEntity;
      id: string;
      op: RtOp;
      topicKind: RtTopicKind;
    }>,
  ) => void;
  /** A refused join (RLS denied the topic). Never retried silently. */
  onDenied?: (scope: RtScope) => void;
  /** The wire's connection state, per scope — the same three words the
   *  v1 liveQuery status speaks ('connected' | 'reconnecting' | 'closed';
   *  engine-stream maps them onto the chip). Fired on every channel
   *  state transition the module sees: SUBSCRIBED → connected,
   *  CHANNEL_ERROR/TIMED_OUT → reconnecting (a rejoin follows), the
   *  socket's CLOSED → closed (supabase-js re-subscribes on socket
   *  reconnect; the next SUBSCRIBED re-arms), a denied join → closed.
   *  The board surface's chip consumes this when the v2 source drives
   *  the board — the v1 wire never opens there (card #289's follow-up). */
  onStatus?: (scope: RtScope, status: 'connected' | 'reconnecting' | 'closed') => void;
  /** The catch-up call on a revision gap — D4's changesSinceBoard for a
   *  board scope, the workspace counter's equivalent later. At most one
   *  in flight; the next gap after it resolves may fire again. */
  catchUp?: (scope: RtScope, sinceRev: number) => void | Promise<void>;
  /** Default: the shared browserClient(). */
  client?: RtClientLike;
  /** The topic-version read. Default: realtime_topic_versions (0128) on
   *  the normal client, keyed by the versionless scope key — a missing
   *  row is version 1, the migration's own coalesce default. */
  readVersions?: (keys: string[]) => Promise<Map<string, number>>;
  /** Default: realtimeAuthToken (setAuth before subscribe, L1). */
  authToken?: () => Promise<string | null>;
  /** The burst window for notice coalescing (the fold's 80 ms). */
  burstMs?: number;
  /** The consumer's tag vocabulary: a card_tag attach whose name it
   *  resolves folds as a chip in place; without one it degrades to a
   *  card-touch (the fold's one small card read). */
  tagNameOf?: TagNameOf;
};

/** D2's targeted reads: explicit column lists (A2 — never wider than the
 *  table's SELECT policy, never a token or an email), scoped by the
 *  notice's id. board_access / board_team_access read every row the
 *  viewer can see for the board (the composite key starts with it) —
 *  the visibility-shaping re-read ADR-0003 allows. */
const NOTICE_READS: Record<RtNoticeEntity, { table: string; columns: string; byBoard?: boolean }> =
  {
    board: {
      table: 'boards',
      columns:
        'id, name, description, workspace_id, created_by, access_delegation, client_op, retired_at, retired_by, created_at, updated_at',
    },
    board_access: {
      table: 'board_person_grants',
      columns: 'board_id, user_id, workspace_id, access',
      byBoard: true,
    },
    board_team_access: {
      table: 'board_team_grants',
      columns: 'board_id, team_id, workspace_id, access',
      byBoard: true,
    },
    workspace_invite: {
      table: 'workspace_invites',
      // Never email, never token (D2) — the two columns are excluded by
      // name here, the same way the trigger must.
      columns: 'id, workspace_id, role, status, invited_by, created_at',
    },
    // 0139's theme notice: the consumer re-reads its own profile (the
    // theme sync's onNotices path); this entry only satisfies the table.
    user_profile: { table: 'profiles', columns: 'id, theme' },
    notification: {
      table: 'notifications',
      columns:
        'id, user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, href, agent, body, created_at, seen_at',
    },
  };

type TopicState = {
  scope: RtScope;
  version: number;
  refs: number;
  channel: RtChannelLike | null;
  /** The join was refused — surfaced once, never retried. */
  denied: boolean;
  subscribed: boolean;
  /** A manual rejoin was attempted since the last SUBSCRIBED (the one
   *  blind retry a REFUSAL gets before denial; socket errors never
   *  consume it). */
  rejoined: boolean;
  /** A join is in flight (the token/version awaits) — no second one. */
  joining: boolean;
  /** The last revision the fold saw on this topic (the catch-up key). */
  lastRev: number | null;
  /** A catch-up is in flight — gaps queue behind it, never stack. */
  catchUpPending: boolean;
};

/**
 * Is this subscribe-callback error the server's phx_reply verdict (RLS
 * denied the join) rather than a transport failure? realtime-js normalizes
 * transport reasons (CloseEvent, Event, Error, string, undefined) into an
 * Error whose cause is the raw event, while a join refusal wraps the reply
 * payload as the cause (`new Error(message, { cause: payload })`). A DOM
 * event carries `type` (and a CloseEvent a numeric `code`); a reply payload
 * is a plain object. Only a refusal is denyable (#316).
 */
const isServerRefusal = (err: unknown): boolean => {
  if (!(err instanceof Error)) return false;
  const cause = err.cause;
  if (!cause || typeof cause !== 'object') return false; // Error/string/undefined
  const detail = cause as { type?: unknown; code?: unknown };
  if (typeof detail.type === 'string') return false; // a DOM Event/CloseEvent
  if (typeof detail.code === 'number') return false; // a CloseEvent/socket code
  return true; // the phx_reply payload
};

export type RtTransport = {
  /** Take one reference on the scope's topic. The first reference joins;
   *  further ones share the channel. Flag off: a no-op — no channel. */
  acquire: (scope: RtScope) => void;
  /** Drop one reference. The last release removes the channel. */
  release: (scope: RtScope) => void;
  /** The durable poll's hook: re-read every live topic's version and
   *  rotate (rejoin under the new name) where it changed. */
  poll: () => Promise<void>;
  /** Remove every channel (sign-out; tests). */
  dispose: () => void;
};

export function createRtTransport(options: RtTransportOptions): RtTransport {
  const burstMs = options.burstMs ?? 80;
  const client: RtClientLike | null = options.client ?? (browserClient() as RtClientLike | null);
  const states = new Map<string, TopicState>();
  let disposed = false;

  // Token refresh mid-connection: the socket must hold the fresh token
  // or the next realtime RLS check fails. supabase-js surfaces the
  // refreshed session through onAuthStateChange — re-arm setAuth here.
  let unwatchAuth: (() => void) | undefined;
  if (client?.auth && client.realtime) {
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        client.realtime?.setAuth(session.access_token);
      }
    });
    unwatchAuth = () => data?.unsubscribe?.();
  }

  const defaultReadVersions = async (keys: string[]): Promise<Map<string, number>> => {
    const map = new Map<string, number>();
    if (!client || keys.length === 0) return map;
    try {
      // 0128's shape: one row per (scope, scope_id), RLS-scoped to the
      // scopes the caller can access — a missing row IS version 1 (the
      // migration's own coalesce default). An error (older stack) reads
      // the same way.
      const scopes = [...new Set(keys.map((key) => key.split(':')[0]!))];
      const { data } = await client
        .from('realtime_topic_versions')
        .select('scope,scope_id,version')
        .in('scope', scopes);
      for (const row of (data as Array<{
        scope: string;
        scope_id: string;
        version: unknown;
      }> | null) ?? []) {
        if (!row || typeof row.scope !== 'string' || typeof row.scope_id !== 'string') continue;
        const version = Number(row.version); // bigint arrives as a JSON number (or string past 2^53)
        if (Number.isFinite(version)) map.set(`${row.scope}:${row.scope_id}`, version);
      }
    } catch {
      // version 1 for every key — the missing-row default
    }
    return map;
  };
  const readVersions = options.readVersions ?? defaultReadVersions;

  // ── D2's coalesced targeted reads ─────────────────────────────────────
  type PendingNotice = {
    entity: RtNoticeEntity;
    id: string;
    op: RtOp;
    topicKind: RtTopicKind;
    /** The topic the notice rode (card #306): the empty re-read's scoped
     *  resync is fired for THIS scope, never a blanket call. */
    scope: RtScope;
    /** The scope's revision cursor at queue time (the catch-up seam's
     *  sinceRev, the same shape a revision gap hands over). */
    rev: number | null;
  };
  const pendingNotices = new Map<string, PendingNotice>();
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  // The delivery ledger (card #306): which topic+entity+id keys this
  // transport has delivered at least one read row for. An empty re-read
  // for a ledgered key means access was removed (every row the viewer
  // could see vanished between the burst and the fold); an empty
  // re-read for an unledgered key is genuinely empty — nothing held,
  // nothing to lose, no resync.
  const seenRows = new Set<string>();
  // The scoped resyncs in flight (the revision-gap rule): one per
  // scope, never stacked.
  const resyncInFlight = new Set<string>();

  const readNoticeRow = async (
    notice: RtNoticeEntity,
    id: string,
  ): Promise<Record<string, unknown> | Array<Record<string, unknown>> | null> => {
    if (!client) return null;
    const read = NOTICE_READS[notice];
    try {
      const query = client
        .from(read.table)
        .select(read.columns)
        .eq(read.byBoard ? 'board_id' : 'id', id);
      if (read.byBoard) {
        const { data } = await query;
        return (data as Array<Record<string, unknown>> | null) ?? null;
      }
      const { data } = await query.maybeSingle();
      return (data as Record<string, unknown> | null) ?? null;
    } catch {
      return null; // a failed read degrades to "row unknown" — the poll bounds it
    }
  };

  const flushNotices = async (): Promise<void> => {
    noticeTimer = null;
    const batch = [...pendingNotices.values()];
    pendingNotices.clear();
    // The consumer's own notice path: the burst is handed over whole —
    // still coalesced (one entry per entity+id), never read here. The
    // ledger's scope/rev fields stay internal (card #306) — the seam's
    // shape is the four delivered fields.
    if (options.onNotices) {
      options.onNotices(
        batch.map(({ entity, id, op, topicKind }) => ({ entity, id, op, topicKind })),
      );
      return;
    }
    const foldEvents: FoldEvent[] = [];
    const rows: RtRowEvent[] = [];
    // The burst's visibility losses (card #306): one scoped resync per
    // affected scope, coalesced — never one per empty re-read.
    const lostScopes = new Map<string, { scope: RtScope; rev: number | null }>();
    for (const notice of batch) {
      const result = await readNoticeRow(notice.entity, notice.id);
      const rowEvent = {
        entity: notice.entity,
        id: notice.id,
        op: notice.op,
        topicKind: notice.topicKind,
        row: null as Record<string, unknown> | null,
      };
      if (Array.isArray(result)) {
        const ledgerKey = `${notice.topicKind}:${notice.entity}:${notice.id}`;
        if (result.length > 0) {
          seenRows.add(ledgerKey);
          for (const row of result) rows.push({ ...rowEvent, row });
          // The composite reads are the visibility re-read: on a board page
          // only a full re-snapshot answers them (the spike's access fold).
          if (notice.topicKind === 'board') {
            foldEvents.push({ kind: 'resync', trigger: 'access' });
          }
        } else if (notice.topicKind === 'board') {
          // The board page's own visibility is at stake — its access rows
          // may have been revoked before any notice read delivered them —
          // so its empty re-read always folds the resync, as it does today.
          foldEvents.push({ kind: 'resync', trigger: 'access' });
        } else if (seenRows.delete(ledgerKey)) {
          // Access removed (card #306): rows were delivered on this topic
          // before and the re-read says every one of them is gone. There
          // is nothing to fold — no row exists to carry the loss — so the
          // scope gets its targeted resync (the consumer's own catch-up
          // seam, the same scoped re-land a revision gap takes; A5 holds:
          // a nonempty read still folds with no refetch).
          lostScopes.set(scopeKey(notice.scope), { scope: notice.scope, rev: notice.rev });
        }
        // else: genuinely empty for this viewer — nothing was ever
        // delivered for the key, nothing held, no resync.
      } else {
        rows.push({ ...rowEvent, row: result });
        // A board notice's read IS the board row (the BoardSummary
        // columns) — it folds with no refetch (A5). Gone or invisible:
        // the board is deleted (resync) or its visibility changed.
        if (notice.entity === 'board' && notice.topicKind === 'board') {
          foldEvents.push(
            result
              ? { kind: 'board-row', row: result as unknown as BoardSummary }
              : { kind: 'resync', trigger: notice.op === 'delete' ? 'board-delete' : 'access' },
          );
        }
      }
    }
    for (const [key, lost] of lostScopes) {
      if (resyncInFlight.has(key)) continue; // pending gap: one in flight, never stacked
      resyncInFlight.add(key);
      void Promise.resolve(options.catchUp?.(lost.scope, lost.rev ?? 0)).finally(() => {
        resyncInFlight.delete(key);
      });
    }
    if (foldEvents.length > 0) options.onFoldEvents(foldEvents);
    if (rows.length > 0) options.onRows(rows);
  };

  const queueNotice = (state: TopicState, entity: RtNoticeEntity, id: string, op: RtOp): void => {
    // The burst's coalesce key: entity + row id — three notices for one
    // row in one burst collapse to the one map entry, one read.
    pendingNotices.set(`${entity}:${id}`, {
      entity,
      id,
      op,
      topicKind: state.scope.kind,
      scope: state.scope,
      rev: state.lastRev,
    });
    if (noticeTimer) return;
    noticeTimer = setTimeout(() => void flushNotices(), burstMs);
  };

  // ── join / rejoin / rotate ────────────────────────────────────────────
  const join = async (state: TopicState): Promise<void> => {
    if (state.denied || state.joining || !client || disposed || state.channel) return;
    state.joining = true;
    try {
      // Session before subscribe (L1): the token goes on the socket first,
      // or the private-channel join is refused.
      const token = options.authToken
        ? await options.authToken()
        : await realtimeAuthToken(client as unknown as Parameters<typeof realtimeAuthToken>[0]);
      if (state.refs <= 0 || disposed || state.channel) return; // released or raced mid-await
      if (!token) return; // signed out — the surface owns that state
      // Version before join. User topics are unversioned (the grammar's
      // one exception) and skip the read.
      if (state.scope.kind !== 'user') {
        const versions = await readVersions([scopeKey(state.scope)]);
        if (state.refs <= 0 || disposed || state.channel) return;
        state.version = versions.get(scopeKey(state.scope)) ?? 1;
      }
      const topic = dataTopic(state.scope, state.version);
      const channel = client.channel(topic, { config: { private: true } });
      state.channel = channel;
      channel.on('broadcast', { event: '*' }, (message: { payload: unknown }) => {
        onBroadcast(state, message?.payload);
      });
      const startedAt = Date.now();
      channel.subscribe((status: string, err?: unknown) => {
        if (state.channel !== channel || disposed) return; // a rotate replaced it
        if (status === 'SUBSCRIBED') {
          const ms = Date.now() - startedAt;
          recordJoin(ms);
          state.subscribed = true;
          state.rejoined = false;
          options.onStatus?.(state.scope, 'connected');
          return;
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          options.onStatus?.(state.scope, 'reconnecting');
          // Only a phx_reply refusal is denyable. A socket error (the
          // blocked transport fans out per channel) or a join timeout
          // (no reply at all) is the reconnect ladder's job: the channel
          // stays in place and realtime-js re-subscribes it when the
          // socket heals (#316). Never deny on an outage.
          if (status === 'TIMED_OUT' || !isServerRefusal(err)) return;
          // A refused join: exactly one blind rejoin (the version may
          // have rotated past us) — a second refusal is surfaced and
          // never silently retried.
          if (state.rejoined) {
            deny(state);
          } else {
            state.rejoined = true;
            void rejoin(state, channel);
          }
        }
        if (status === 'CLOSED') {
          // The socket dropped. supabase-js re-subscribes the channel on
          // socket reconnect; the next SUBSCRIBED re-arms and the
          // revision gap logic answers anything missed. Nothing to do
          // here by design — the durable poll bounds the drift — but the
          // wire's word is the chip's: closed, like the v1 wire's.
          options.onStatus?.(state.scope, 'closed');
        }
      });
    } finally {
      state.joining = false;
    }
  };

  const deny = (state: TopicState): void => {
    state.denied = true;
    const channel = state.channel;
    if (channel) {
      state.channel = null;
      void client?.removeChannel(channel);
    }
    options.onStatus?.(state.scope, 'closed');
    options.onDenied?.(state.scope);
  };

  /** One blind rejoin: fresh token, fresh version (it may have rotated
   *  while the channel was down), fresh channel. */
  const rejoin = async (state: TopicState, failed: RtChannelLike): Promise<void> => {
    if (state.channel !== failed) return;
    state.channel = null;
    state.subscribed = false;
    void client?.removeChannel(failed);
    await join(state);
  };

  const onBroadcast = (state: TopicState, payload: unknown): void => {
    const envelope = decodeRtEnvelope(payload);
    if (!envelope) {
      recordDecodeMiss();
      return; // dropped and counted, never thrown
    }
    recordEvent(envelopeBytes(envelope));
    const { outcomes, known } = envelopeToOutcomes(envelope, state.scope.kind, options.tagNameOf);
    if (!known) return; // received-but-unfoldable, the spike's rule
    // The revision cursor: a jump past the next transaction is a gap —
    // exactly one catch-up while it is in flight, then rearm.
    if (typeof envelope.rev === 'number' && Number.isFinite(envelope.rev)) {
      const rev = envelope.rev;
      const last = state.lastRev;
      if (last !== null && rev > last + 1 && !state.catchUpPending) {
        state.catchUpPending = true;
        void Promise.resolve(options.catchUp?.(state.scope, last)).finally(() => {
          state.catchUpPending = false;
        });
      }
      if (last === null || rev > last) state.lastRev = rev;
    }
    const foldEvents: FoldEvent[] = [];
    const rows: RtRowEvent[] = [];
    for (const outcome of outcomes) {
      if (outcome.kind === 'fold') foldEvents.push(...outcome.events);
      else if (outcome.kind === 'row') {
        rows.push({
          entity: outcome.entity,
          id: outcome.id,
          op: outcome.op,
          topicKind: state.scope.kind,
          row: outcome.row,
        });
      } else if (outcome.kind === 'notice') {
        queueNotice(state, outcome.entity, outcome.id, outcome.op);
      } else options.onFeedChanged?.();
    }
    if (foldEvents.length > 0) options.onFoldEvents(foldEvents);
    if (rows.length > 0) options.onRows(rows);
  };

  // ── the public surface ────────────────────────────────────────────────
  const acquire = (scope: RtScope): void => {
    if (disposed) return;
    // The scope gate first: a refused scope means NO channel exists at all.
    if (!options.enabled(scope)) return;
    const key = scopeKey(scope);
    const existing = states.get(key);
    if (existing) {
      existing.refs += 1;
      return;
    }
    const state: TopicState = {
      scope,
      version: 1,
      refs: 1,
      channel: null,
      denied: false,
      subscribed: false,
      rejoined: false,
      joining: false,
      lastRev: null,
      catchUpPending: false,
    };
    states.set(key, state);
    void join(state);
  };

  const release = (scope: RtScope): void => {
    const state = states.get(scopeKey(scope));
    if (!state) return;
    state.refs -= 1;
    if (state.refs > 0) return;
    states.delete(scopeKey(scope));
    const channel = state.channel;
    if (channel) {
      state.channel = null;
      void client?.removeChannel(channel);
    }
  };

  const poll = async (): Promise<void> => {
    if (disposed || !client) return;
    // Batch: one version read for every live versioned topic — the
    // durable poll is the rotation truth (a rotate notice on the old
    // topic may not have arrived).
    const live = [...states.values()].filter(
      (state) => state.scope.kind !== 'user' && !state.denied && state.refs > 0,
    );
    if (live.length === 0) return;
    const versions = await readVersions(live.map((state) => scopeKey(state.scope)));
    if (disposed) return;
    for (const state of live) {
      const next = versions.get(scopeKey(state.scope));
      if (next === undefined || next === state.version) continue;
      // Rotate: drop the old-name channel, rejoin under the new one.
      // lastRev carries over — the revision cursor is the board's, not
      // the topic incarnation's.
      const channel = state.channel;
      if (channel) {
        state.channel = null;
        state.subscribed = false;
        state.rejoined = false;
        void client.removeChannel(channel);
      }
      state.version = next;
      await join(state);
    }
  };

  const dispose = (): void => {
    disposed = true;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = null;
    pendingNotices.clear();
    seenRows.clear();
    resyncInFlight.clear();
    unwatchAuth?.();
    for (const state of states.values()) {
      const channel = state.channel;
      if (channel) {
        state.channel = null;
        void client?.removeChannel(channel);
      }
    }
    states.clear();
  };

  return { acquire, release, poll, dispose };
}

// ── ADR-0030's full decode: one envelope → its outcomes ────────────────
// Lives HERE, not in envelope.ts: the board route statically bundles
// envelope.ts (via the spike's source.ts and the gate) and sits at its
// bundle budget, while this module is wired to no route yet — so the
// outcome table rides the transport until a consumer card ships it.

/** What one decoded envelope means, per ADR-0030's payload table. The
 *  transport routes each kind to its existing consumer — `fold` events to
 *  the board fold, `row` to the entity store's writers, `notice` to the
 *  one coalesced targeted read, `feed` to the D6 staleness ping. There is
 *  no second fold and no second store here: every outcome reuses the
 *  existing vocabulary. */
export type RtOutcome =
  | { kind: 'fold'; events: FoldEvent[] }
  | { kind: 'row'; entity: RtEntity; id: string; op: RtOp; row: Record<string, unknown> }
  | { kind: 'notice'; entity: RtNoticeEntity; id: string; op: RtOp }
  | { kind: 'feed' };

/** D2's five tables: the trigger never ships the row (narrower than the
 *  topic), so the client reads it — one targeted, RLS-scoped read. */
const NOTICE_ENTITIES: ReadonlySet<string> = new Set([
  'board',
  'board_access',
  'board_team_access',
  'workspace_invite',
  'notification',
  'user_profile',
]);

/** Full-row entities with no fold kind: their rows go to the entity
 *  store's writers (`team` → writeTeams, `workspace_member` →
 *  writeMembers, `profile` → the member display patch, `event` → the D4
 *  replay rows, `workspace` → the workspace row) — or, for the two
 *  chat/comment surfaces, to the v2 board topic's composite hub
 *  (lib/rt/board-topic.ts, card #290), whose pages render them. */
const ROW_ENTITIES: ReadonlySet<string> = new Set([
  'tag',
  'event',
  'board_message',
  'card_comment',
  'team',
  'workspace',
  'workspace_member',
  'profile',
]);

/**
 * One envelope → the outcomes it means, given the topic kind it arrived
 * on. Unknown entities still count as received-but-unfoldable (the spike
 * rule, intact) — never a throw.
 */
export function envelopeToOutcomes(
  envelope: RtEnvelope,
  topicKind: RtTopicKind,
  tagNameOf?: TagNameOf,
): { outcomes: RtOutcome[]; known: boolean } {
  const { entity, op } = envelope;
  const id = envelope.id ?? '';
  const source = envelope.row ?? envelope.patch ?? {};
  if (entity === 'feed') return { outcomes: [{ kind: 'feed' }], known: true };
  if (NOTICE_ENTITIES.has(entity)) {
    return {
      outcomes: [{ kind: 'notice', entity: entity as RtNoticeEntity, id, op }],
      known: true,
    };
  }
  if (entity === 'tag') {
    // The vocabulary rides BOTH consumers: the fold's tag-upsert rewrites
    // the board chips in memory, the row feeds the store's writeTags.
    const outcomes: RtOutcome[] = [];
    if (envelope.row)
      outcomes.push({ kind: 'fold', events: envelopeToFoldEvents(envelope).events });
    outcomes.push({ kind: 'row', entity, id, op, row: source });
    return { outcomes, known: true };
  }
  if (ROW_ENTITIES.has(entity) || (entity === 'team_member' && topicKind !== 'board')) {
    // team_member is the split case: a board page resyncs (the spike's
    // fold, below); the workspace roster ingests the full row.
    return { outcomes: [{ kind: 'row', entity, id, op, row: source }], known: true };
  }
  // The board-side data plane (list, card, card_tag, card_assignee,
  // card_counter, revision) — and a board-topic team_member, which the
  // spike folds as a visibility resync.
  const { events, known } = envelopeToFoldEvents(envelope, tagNameOf);
  return { outcomes: events.length > 0 ? [{ kind: 'fold', events }] : [], known };
}
