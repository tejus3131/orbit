// The rt v2 dashboard source (card #292, ADR-0030): the ONE fold from
// transport row events into the dashboard's EXISTING durable shape — a
// BoardsSnapshot. The dashboard's scope is wider than a workspace
// surface's: it joins EVERY workspace topic the viewer belongs to plus
// the personal topic `user:<uid>` (0134's membership/notice lane).
//
// What lands here, per the payload table:
//   * `board` notices (D2 id-only) — the transport performs its targeted
//     RLS-scoped read and delivers the BoardSummary-shaped result (null:
//     gone, retired, or invisible to this viewer). The row patches the
//     fork's board list; a null or retired row REMOVES the board — a
//     board the viewer cannot see never appears, nothing is assumed.
//   * `board_access` / `board_team_access` notices — the composite
//     visibility re-read (ADR-0003), one row event per row; grouped by
//     board, the fork rebuilds that board's access info. Team grants
//     resolve the team's name from the workspace topic's `team` rows.
//   * `team` full rows — only the name map the access rebuild reads.
//   * the personal topic's `workspace_member` notice (0134: MY row,
//     id = workspace_id) — MY membership changed: joined, role change,
//     removed. The fold does not interpret it; the consumer revalidates
//     the workspaces query and re-lands a boards snapshot (which also
//     adds the new workspace's topic — the join journey).
//   * `notification` / `workspace_invite` rows, `profile` display
//     patches and workspace-topic roster rows never reach the fork —
//     they are other surfaces' data (the inbox card, the roster).
//
// One fold, one store (A5): the fork patches the snapshot only — the
// entity store is fed by the engine's existing ingest pass
// (ingestBoardsSnapshot), exactly like a snapshot today. The v1 path
// (boardsStream) is untouched: the consumer branches on the flag, and
// flag off none of this runs (A7 — no channel, no fork pull).
//
// Channel count (ADR-0030 / the card): one channel per workspace the
// viewer belongs to, plus one personal topic — Supabase's free tier
// allows 100 channels per connection, so a viewer past ~99 workspaces
// exceeds the cap and Supabase refuses the excess joins; the transport
// surfaces a refused join as denied (never retried) and the durable
// poll's snapshot keeps those workspaces' lists fresh. There is no
// silent fallback to an unfiltered channel.
import { createEffect, createSignal, runWithOwner, type Owner } from 'solid-js';

import { cancellable, type CancellableStream } from '../cache';
import type { RtRowEvent, RtScope, RtTransport } from '../rt/connection';
import type { BoardAccessInfo, BoardsSnapshot } from './read';
import type { BoardSummary } from './types';

/** The browser-only transport seam (card #292): the wire's lazy ready
 *  path imports these modules and injects them, so this module's static
 *  graph stays just solid + cache — the '/' route's dynamic-import
 *  manifest is one asset-path string per static dep chunk, and with the
 *  transport (and its supabase client graph) behind the second import
 *  the manifest measures ~0.15 KiB lighter (A9 forbids a budget raise). */
type RtDeps = {
  createRtTransport: typeof import('../rt/connection').createRtTransport;
  connectivity: typeof import('../offline-state').connectivity;
};

/** The engine poll's cadence (engine-timings POLL_MS): the topic-version
 *  rotation check rides the same durable rhythm — a version change is a
 *  trigger-bumped fact (A4), so a poll (not a push) is the truth. */
const POLL_MS = 20_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The membership-notice quiet beat (the v1 watch's own 200 ms): a
 *  workspace delete cascades one membership row per member — revalidate
 *  once per burst, not once per row. */
const MEMBERSHIP_QUIET_MS = 200;

export type DashboardRtOptions = {
  /** The flag gate (D8). False: acquire is a no-op — no channel, no
   *  version read, no notice read (the transport's own gate; A7). */
  enabled: () => boolean;
  meId: () => string | null;
  /** The viewer's workspace ids (reactive): one topic each. */
  workspaceIds: () => string[];
  /** A full boards snapshot read (the existing getBoardsSnapshot): the
   *  D3 revision-gap catch-up AND the initial landing. */
  resnapshot: () => Promise<BoardsSnapshot | null>;
  /** MY membership row changed on the personal topic, or a joined
   *  workspace's row changed (the workspace row rides its topic):
   *  revalidate the workspaces query and re-land a snapshot. */
  onMembershipChanged?: () => void;
  /** The browser-only transport seam (see RtDeps): injected so the
   *  transport's module graph stays behind the wire's lazy import. */
  rtDeps: RtDeps;
};

export type DashboardRt = {
  /** The durable source (the fork's live fold). The engine's existing
   *  merge + ingest passes consume every landing — no second fold (A5).
   *  The cachedStream wrapper at the consumer seeds from the `boards`
   *  cache and writes every emission back (the offline contract). */
  streamSource: () => CancellableStream<BoardsSnapshot>;
  /** Adopt a snapshot an existing durable read just returned (the
   *  engine's refresh/poll path) so the fork never re-delivers older
   *  state than the poll already landed. */
  adopt: (snapshot: BoardsSnapshot) => void;
  /** Take/release the topic set for THIS viewer: one workspace topic
   *  per id plus the personal topic. Diffing internally — the effect
   *  over the workspaces query just hands the current truth in. */
  syncScopes: (workspaceIds: string[], meId: string | null) => void;
  /** True when the v2 source is serving (the flag is on). */
  active: () => boolean;
  /** The v2 wire word for the engine's status mapping: the connection
   *  tracks the device's connectivity (the poll bounds a degraded
   *  socket — the v1 wire's SSE status has no v2 equivalent). */
  status: () => 'connected' | 'closed';
  /** Remove every channel and timer (route disposal). */
  dispose: () => void;
};

// ── the fork: the dashboard's topic-folded snapshot ──────────────────────

type Fork = {
  snapshot: BoardsSnapshot;
  /** Team id → name, patched from the workspace topics' full `team`
   *  rows — the access rebuild resolves grant names with it. */
  teams: Map<string, string>;
  version: number;
  waiters: Array<() => void>;
};

const bump = (fork: Fork) => {
  fork.version += 1;
  for (const wake of fork.waiters.splice(0)) wake();
};

/** Fresh-identity copy of a snapshot (the engine's clone contract). */
function cloneSnapshot(s: BoardsSnapshot): BoardsSnapshot {
  return {
    boards: s.boards.map((b) => ({ ...b })),
    access: Object.fromEntries(
      Object.entries(s.access).map(([key, info]) => [
        key,
        { users: info.users.map((u) => ({ ...u })), teams: info.teams.map((t) => ({ ...t })) },
      ]),
    ),
  };
}

const updatedDesc = (a: BoardSummary, b: BoardSummary) =>
  +new Date(b.updated_at) - +new Date(a.updated_at);

/** THE fold: one transport row batch → the fork's snapshot. The
 *  composite access reads deliver one row event PER ROW of the board's
 *  visibility re-read — grouped by board first, so the rebuild sees the
 *  burst's full set and never wipes siblings (the read IS the
 *  visibility-shaped answer, ADR-0003). */
function applyRows(fork: Fork, rows: RtRowEvent[], options: DashboardRtOptions): void {
  let touched = false;
  const userAccessGroups = new Map<string, Record<string, unknown>[]>();
  const teamAccessGroups = new Map<string, Record<string, unknown>[]>();
  for (const event of rows) {
    if (event.entity === 'board_access') {
      if (event.row) {
        const group = userAccessGroups.get(event.id) ?? [];
        group.push(event.row);
        userAccessGroups.set(event.id, group);
      }
      continue;
    }
    if (event.entity === 'board_team_access') {
      if (event.row) {
        const group = teamAccessGroups.get(event.id) ?? [];
        group.push(event.row);
        teamAccessGroups.set(event.id, group);
      }
      continue;
    }
    const { entity, op } = event;
    const row = event.row;
    switch (entity) {
      case 'board': {
        const id = typeof row?.id === 'string' ? row.id : null;
        const retiredAt = typeof row?.retired_at === 'string' ? row.retired_at : null;
        // The workspace-topic board notice is id-only (0132): the row
        // here is the transport's targeted read — null means the viewer
        // cannot see the board (a private one) or it is gone. Either
        // way it leaves the list: visibility-shaped, nothing assumed
        // (D2). Retired boards leave the dashboard too (#268).
        if (!row || !id || op === 'delete' || retiredAt) {
          const gone = id ?? event.id;
          const boards = fork.snapshot.boards.filter((b) => b.id !== gone);
          if (boards.length !== fork.snapshot.boards.length) {
            fork.snapshot.boards = boards;
            delete fork.snapshot.access[gone];
          }
          touched = true;
          break;
        }
        const boards = fork.snapshot.boards.filter((b) => b.id !== id);
        boards.push(row as unknown as BoardSummary);
        boards.sort(updatedDesc);
        fork.snapshot.boards = boards;
        touched = true;
        break;
      }
      case 'team':
        if (row && typeof row.id === 'string') {
          fork.teams.set(
            row.id,
            typeof row.name === 'string' ? row.name : (fork.teams.get(row.id) ?? ''),
          );
        }
        break;
      case 'workspace_member':
        // The workspace topic's full roster rows are other surfaces'
        // data. The PERSONAL topic's row (0134: id = workspace_id, no
        // row) is MY membership changing — the one signal here.
        if (event.topicKind === 'user') {
          options.onMembershipChanged?.();
          touched = true;
        }
        break;
      case 'workspace':
        // The workspace row (rename, policy) rides its topic: the
        // workspaces query is the dashboard header's source — ping it.
        options.onMembershipChanged?.();
        touched = true;
        break;
      default:
        break; // notification, invite, profile, roster rows — not the dashboard's
    }
  }
  const rebuild = (
    boardId: string,
    groups: Map<string, Record<string, unknown>[]>,
    kind: 'users' | 'teams',
  ): void => {
    if (!UUID.test(boardId)) return;
    const info: BoardAccessInfo = fork.snapshot.access[boardId] ?? { users: [], teams: [] };
    const next: BoardAccessInfo = { users: [...info.users], teams: [...info.teams] };
    next[kind] = [];
    for (const row of groups.get(boardId) ?? []) {
      const access = row.access === 'edit' || row.access === 'view' ? row.access : null;
      if (!access) continue;
      if (kind === 'users') {
        if (typeof row.user_id === 'string') next.users.push({ userId: row.user_id, access });
      } else if (typeof row.team_id === 'string') {
        next.teams.push({
          teamId: row.team_id,
          name: fork.teams.get(row.team_id) ?? '',
          access,
        });
      }
    }
    fork.snapshot.access[boardId] = next;
    touched = true;
  };
  for (const [boardId] of userAccessGroups) rebuild(boardId, userAccessGroups, 'users');
  for (const [boardId] of teamAccessGroups) rebuild(boardId, teamAccessGroups, 'teams');
  if (touched) bump(fork);
}

// ── the source ───────────────────────────────────────────────────────────

/** The dashboard's lazy v2 wiring (card #292): the flags snapshot graph
 *  and this transport module both stay OUT of the '/' route's initial
 *  closure — the budget has no room for the shared-chunk wrappers (A9
 *  forbids a raise) — so the route hands in its reactive closures and
 *  this module resolves the flag, builds the source flag-on, owns the
 *  topic-set effect (under the route's owner) and the disposal. Flag-off
 *  (or server render) sourceStream answers the v1 channel handed in as
 *  `fallback`: the route serves it exactly as before (A7), and watch()
 *  flips true so the v1 MembershipWatch mounts. The decision is per
 *  mount: flags only revalidate on an identity change (FlagSync), and
 *  an identity change arrives with fresh HTML. */
export type DashboardWire = {
  /** The durable source: the v2 fork's stream flag-on, the v1 channel
   *  flag-off — the consumer's cachedStream seeds its cache either way
   *  before this resolves, so the open mark is unchanged. */
  sourceStream: () => Promise<AsyncIterable<BoardsSnapshot>>;
  /** The v2 wire word for the engine's status mapping — null while the
   *  v1 channel is the source (its own status word applies). */
  status: () => 'connected' | 'closed' | null;
  /** The durable poll's re-land adopts into the fork (no-op flag-off). */
  adopt: (snapshot: BoardsSnapshot) => void;
  /** True only when the decision said v1 — MembershipWatch's gate; the
   *  watch never mounts flag-on, so myMembershipWatch is never invoked. */
  watch: () => boolean;
  dispose: () => void;
};

export function createDashboardWire(options: {
  /** The route component's owner: the topic-set effect and the disposal
   *  register under it, so they die with the route. */
  owner: Owner | null;
  me: () => { id?: string | null } | null;
  workspaces: () => Array<{ id: string }>;
  resnapshot: () => Promise<BoardsSnapshot | null>;
  /** The v1 channel, decided here (not in the route chunk) so the
   *  flag-off branch costs the route nothing. */
  fallback: () => AsyncIterable<BoardsSnapshot>;
  /** The route's membership reaction: fired after the shared journey
   *  the route runs (membershipChangedJourney) — the engine refresh. */
  onMembershipChanged?: () => void;
}): DashboardWire {
  let rt: DashboardRt | null = null;
  const [decided, setDecided] = createSignal(false);
  const decide = async () => {
    // Server render serves the v1 seed exactly as before — the transport
    // is browser-only and the SSR output must stay byte-identical (A7).
    // (window, not @solidjs/web's isServer: a static @solidjs/web import
    // would pin the web chunk into this module's dynamic-import manifest
    // in the '/' route chunk — measured bytes A9 forbids spending.)
    if (typeof window === 'undefined') {
      setDecided(true);
      return;
    }
    const { flagValue, getFlagSnapshot } = await import('../flags/snapshot');
    const on = flagValue(await getFlagSnapshot(), 'rt_v2_workspace');
    if (!on) {
      setDecided(true);
      return;
    }
    // The transport graph rides its own import (see RtDeps): flag-on
    // only, parallel with nothing else pending at this point.
    const [{ createRtTransport }, { connectivity }] = await Promise.all([
      import('../rt/connection'),
      import('../offline-state'),
    ]);
    rt = createDashboardRt({
      enabled: () => true,
      rtDeps: { createRtTransport, connectivity },
      meId: () => options.me()?.id ?? null,
      workspaceIds: () => options.workspaces().map((w) => w.id),
      resnapshot: options.resnapshot,
      onMembershipChanged: options.onMembershipChanged,
    });
    // The topic set follows the viewer's workspaces (the join journey: a
    // new workspace's topic is acquired live, no reload) — one topic per
    // workspace plus the personal topic, ref-counted in the source. The
    // first sync runs here (rt is set); the effect tracks the workspaces
    // and the session for every change after it.
    rt.syncScopes(
      options.workspaces().map((w) => w.id),
      options.me()?.id ?? null,
    );
    runWithOwner(options.owner, () =>
      createEffect(
        () => [options.workspaces().map((w) => w.id), options.me()?.id ?? null] as const,
        ([ids, meId]) => rt?.syncScopes([...ids], meId),
      ),
    );
    setDecided(true);
  };
  // The decision never rejects into the engine's stream: an unreachable
  // flags read (offline before the decision lands — the offlineQuery
  // wrapper's cold-device rethrow, #254's contract — or a failed
  // server-function call) must not change the offline face. Decide v1:
  // the route serves its v1 channel and mounts the watch exactly as
  // flag-off (A7). rt stays null.
  const ready = (async () => {
    try {
      await decide();
    } catch {
      setDecided(true);
    }
  })();
  return {
    sourceStream: async () => {
      await ready;
      return rt ? rt.streamSource() : options.fallback();
    },
    status: () => (decided() ? (rt?.status() ?? null) : null),
    adopt: (snapshot) => rt?.adopt(snapshot),
    watch: () => decided() && rt === null,
    dispose: () => void ready.then(() => rt?.dispose()),
  };
}

export function createDashboardRt(options: DashboardRtOptions): DashboardRt {
  let fork: Fork | null = null;
  let serving = false;
  let heldScopes = new Set<string>();
  let membershipTimer: ReturnType<typeof setTimeout> | null = null;

  const forkFor = (): Fork => {
    if (!fork)
      // A local empty seed, not ./read's EMPTY_BOARDS: a value import
      // would pin the read module into a shared chunk whose wrapper the
      // '/' entry closure then counts (measured +0.2 KiB).
      fork = { snapshot: { boards: [], access: {} }, teams: new Map(), version: 0, waiters: [] };
    return fork;
  };

  const membershipPing = () => {
    // One call per burst — the quiet beat, then the consumer revalidates.
    if (membershipTimer) return;
    membershipTimer = setTimeout(() => {
      membershipTimer = null;
      options.onMembershipChanged?.();
    }, MEMBERSHIP_QUIET_MS);
  };

  const resnapshot = async (): Promise<void> => {
    const snapshot = await options.resnapshot().catch(() => null);
    // The fork OWNS its state: clone on adopt, never alias the caller's
    // object — a later fold must not mutate a snapshot another surface
    // (the cache seed, the engine's merge) may still hold.
    if (!snapshot || !fork) return;
    fork.snapshot = cloneSnapshot(snapshot);
    bump(fork);
  };

  const allowed = (scope: RtScope): boolean =>
    options.enabled() &&
    (scope.kind === 'user'
      ? scope.id === options.meId()
      : options.workspaceIds().includes(scope.id));

  const transport: RtTransport = options.rtDeps.createRtTransport({
    enabled: (scope) => allowed(scope),
    onFoldEvents: () => {}, // the dashboard has no board fold — the snapshot is the whole shape
    onRows: (rows) => {
      if (!fork) return;
      applyRows(fork, rows, { ...options, onMembershipChanged: membershipPing });
    },
    catchUp: (scope) => {
      // D3: a revision gap = ONE re-land through the existing snapshot
      // path (the same shape the workspace surface's catch-up takes).
      if (scope.kind !== 'workspace') return;
      return resnapshot();
    },
  });

  // Topic-version rotation rides the durable poll's rhythm (A4: versions
  // are trigger-bumped; the poll is the truth).
  const pollTimer = setInterval(() => void transport.poll(), POLL_MS);

  const source = (): CancellableStream<BoardsSnapshot> => {
    const f = forkFor();
    serving = options.enabled();
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      bump(f); // settle the parked waiter so the generator can return
    };
    const generator = async function* (): AsyncGenerator<BoardsSnapshot> {
      try {
        // The wake cursor, captured BEFORE any yield: everything that
        // bumps the fork while the consumer processes a landing must be
        // visible to the next pull (the lost-wakeup rule, rt-detail's).
        let seen = f.version;
        // The initial landing: the same full read the v1 stream's first
        // yield runs. cachedStream's seed (the consumer's wrapper) has
        // already painted the cache — this is the revalidate leg.
        const snapshot = await options.resnapshot().catch(() => null);
        if (cancelled) return;
        if (snapshot) {
          f.snapshot = cloneSnapshot(snapshot);
          seen = f.version;
          yield cloneSnapshot(snapshot);
        }
        // Live: every fold lands as a durable emission. The waiter parks
        // the generator exactly like the v1 stream parks on its channel.
        while (!cancelled) {
          if (f.version === seen) {
            await new Promise<void>((resolve) => f.waiters.push(resolve));
          }
          if (cancelled) return;
          seen = f.version;
          yield cloneSnapshot(f.snapshot);
        }
      } finally {
        cancelled = true;
      }
    };
    return cancellable(generator(), cancel);
  };

  return {
    streamSource: () => source(),
    adopt: (snapshot) => {
      const f = forkFor();
      f.snapshot = cloneSnapshot(snapshot);
      bump(f);
    },
    syncScopes: (workspaceIds, meId) => {
      const next = new Set<string>();
      for (const id of workspaceIds) if (UUID.test(id)) next.add(`workspace:${id}`);
      if (meId && UUID.test(meId)) next.add(`user:${meId}`);
      for (const key of heldScopes) {
        if (!next.has(key)) {
          const [kind, id] = key.split(':') as [RtScope['kind'], string];
          transport.release({ kind, id });
        }
      }
      for (const key of next) {
        if (!heldScopes.has(key)) {
          const [kind, id] = key.split(':') as [RtScope['kind'], string];
          transport.acquire({ kind, id });
        }
      }
      heldScopes = next;
    },
    active: () => serving && options.enabled(),
    status: () => (options.rtDeps.connectivity() === 'offline' ? 'closed' : 'connected'),
    dispose: () => {
      if (membershipTimer) clearTimeout(membershipTimer);
      membershipTimer = null;
      clearInterval(pollTimer);
      transport.dispose();
      fork = null;
      heldScopes = new Set();
    },
  };
}
