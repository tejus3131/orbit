// The rt v2 workspace-topic source (card #291, ADR-0030): the ONE fold
// from transport row events into the workspace surfaces' EXISTING durable
// shape — a WorkspaceDetail. It holds the topic's folded detail (the
// fork), streams it as the sync engine's durable source, and performs the
// D3 revision-gap catch-up through the existing snapshot path.
//
// What lands here (0132's payloads, ADR-0030's table):
//   * full rows — workspace, workspace_member, team, team_member, tag,
//     profile — patch the fork's detail;
//   * D2 id-only notices — the transport performs its own targeted read
//     and delivers the result as a row (null: gone or RLS-invisible);
//   * the D6 feed-changed notice never reaches the fork — it is the
//     tag page's staleness ping (onFeedChanged), nothing more. The
//     transport injects a message uuid as the feed notice's id; it is
//     NEVER treated as an entity id here (RT05's finding).
//
// One fold, one store (A5): the fork patches detail only — the entity
// store is fed by the engine's existing ingest pass (ingestWorkspaceDetail)
// when the generator's landing merges, exactly like a snapshot today. The
// v1 stream (workspaceStream) no longer feeds these surfaces (card #296
// removed the rt_v2_workspace flag): this source is the only path.
//
// Invite safety (D2): workspace_invites arrive as notices whose targeted
// read carries no email (the transport's column list never names it). A
// NEW invite the viewer does not know needs its display row, so this
// module performs the ONE additional targeted, RLS-scoped read of that
// single row WITH its display columns — a non-admin's read returns null
// (RLS) and nothing is assumed; the token column is never selected. An
// unknown or invisible invite is simply not painted.
import { cacheGet, cachePut, cancellable, type CancellableStream } from '../cache';
import { connectivity } from '../offline-state';
import { createRtTransport, type RtRowEvent, type RtTransport } from '../rt/connection';
import { browserClient } from '../supabase-client';
import { getWorkspaceSnapshot } from './queries';
import { EMPTY_DETAIL } from './types';
import type { Invite, InviteRole, Member, TeamView, WorkspaceDetail, WorkspaceRole } from './types';

/** The engine poll's cadence (engine-timings POLL_MS): the topic-version
 *  rotation check rides the same durable rhythm — a version change is a
 *  trigger-bumped fact (A4), so a poll (not a push) is the truth. */
const POLL_MS = 20_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fresh-identity copy of a detail (the engine's clone contract). */
function cloneDetail(d: WorkspaceDetail): WorkspaceDetail {
  return {
    workspace: { ...d.workspace },
    myRole: d.myRole,
    members: d.members.map((m) => ({ ...m })),
    invites: d.invites.map((i) => ({ ...i })),
    boards: d.boards.map((b) => ({ ...b })),
    access: { ...d.access },
    tags: d.tags.map((t) => ({ ...t })),
    teams: d.teams.map((team) => ({ ...team, members: team.members.slice() })),
    deactivatedTeams: d.deactivatedTeams.map((t) => ({ ...t })),
    retiredBoards: d.retiredBoards.map((b) => ({ ...b })),
    teamAccess: Object.fromEntries(
      Object.entries(d.teamAccess).map(([key, value]) => [key, value.slice()]),
    ),
  };
}

export type WorkspaceRtOptions = {
  /** The workspace this surface folds. An empty/non-uuid key ends the
   *  source quietly (the v1 stream's own rule — no bindings on ''). */
  workspaceId: () => string;
  meId: () => string | null;
  /** The D6 feed-changed notice: the cached feed window may be stale —
   *  the existing debounced read answers it (the tag page). */
  onFeedChanged?: () => void;
  /** THIS viewer's membership row was removed on the topic — the page
   *  stops being theirs (the relay path's own navigate-home parity). */
  onSelfRemoved?: () => void;
};

/** The v2 source a workspace surface wires its engine to. */
export type WorkspaceRt = {
  /** The durable source (cache seed → snapshot → topic fold). The
   *  engine's existing folds (mergeWorkspaceDetail + the ingest pass)
   *  consume every landing — no second fold (A5). */
  streamSource: (key: string) => CancellableStream<WorkspaceDetail>;
  /** The D3 revision-gap catch-up: ONE resnapshot through the existing
   *  snapshot path (never a replay read); the fork re-lands it. */
  catchUp: () => Promise<void>;
  /** Adopt a snapshot an existing durable read just returned (the
   *  engine's refresh/poll path) so the fork never re-delivers older
   *  state than the poll already landed. */
  adopt: (snapshot: WorkspaceDetail) => void;
  /** The v2 wire word for the engine's status mapping: the connection
   *  tracks the device's connectivity (the poll bounds a degraded
   *  socket — the v1 stream's SSE status has no v2 equivalent). */
  status: () => 'connected' | 'closed';
  /** Remove every channel and timer (route disposal). */
  dispose: () => void;
};

// ── the fork: one workspace's topic-folded detail ───────────────────────

type Fork = {
  detail: WorkspaceDetail;
  version: number;
  waiters: Array<() => void>;
};

const bump = (fork: Fork) => {
  fork.version += 1;
  for (const wake of fork.waiters.splice(0)) wake();
};

/** True when the row introduced a member the fork did not hold: the
 *  member event carries no profile fields, so the caller re-reads the
 *  snapshot for the name, username and avatar (the v1 stream re-read the
 *  whole detail on a join). */
const upsertMember = (d: WorkspaceDetail, row: Record<string, unknown>): boolean => {
  const userId = typeof row.user_id === 'string' ? row.user_id : null;
  const role = typeof row.role === 'string' ? (row.role as WorkspaceRole) : null;
  if (!userId || !role) return false;
  const existing = d.members.find((m) => m.user_id === userId);
  if (existing) {
    if (existing.role !== role)
      d.members = d.members.map((m) => (m.user_id === userId ? { ...m, role } : m));
  } else {
    const member: Member = {
      user_id: userId,
      // The re-read this join asks for fills it in.
      person_id: '',
      role,
      display_name: null,
      username: null,
      email: null,
      avatar_url: null,
      created_at: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
    };
    d.members = [...d.members, member];
    return true;
  }
  return false;
};

const patchMemberDisplay = (d: WorkspaceDetail, row: Record<string, unknown>): void => {
  const userId = typeof row.id === 'string' ? row.id : null;
  if (!userId) return;
  const name = typeof row.display_name === 'string' ? row.display_name : null;
  const avatar = typeof row.avatar_url === 'string' ? row.avatar_url : null;
  d.members = d.members.map((m) =>
    m.user_id === userId
      ? { ...m, display_name: name ?? m.display_name, avatar_url: avatar ?? m.avatar_url }
      : m,
  );
};

const upsertTeam = (d: WorkspaceDetail, row: Record<string, unknown>): void => {
  const id = typeof row.id === 'string' ? row.id : null;
  if (!id) return;
  const existing = d.teams.find((t) => t.id === id);
  const team: TeamView = {
    id,
    name: typeof row.name === 'string' ? row.name : (existing?.name ?? ''),
    description:
      typeof row.description === 'string' ? row.description : (existing?.description ?? ''),
    members: existing?.members ?? [],
  };
  d.teams = existing
    ? d.teams.map((t) => (t.id === id ? team : t))
    : [...d.teams, team].sort((a, b) => a.name.localeCompare(b.name));
};

const patchTeamMember = (d: WorkspaceDetail, row: Record<string, unknown>): void => {
  const teamId = typeof row.team_id === 'string' ? row.team_id : null;
  const userId = typeof row.user_id === 'string' ? row.user_id : null;
  const role = typeof row.role === 'string' ? (row.role as 'admin' | 'member') : null;
  if (!teamId || !userId) return;
  const team = d.teams.find((t) => t.id === teamId);
  if (!team) return; // a membership for a team the fork never met — the poll bounds it
  const members = team.members.filter((m) => m.user_id !== userId);
  if (role) members.push({ user_id: userId, role });
  d.teams = d.teams.map((t) => (t.id === teamId ? { ...t, members } : t));
};

const patchWorkspaceRow = (d: WorkspaceDetail, row: Record<string, unknown>): void => {
  if (d.workspace.id && d.workspace.id !== row.id) return;
  d.workspace = {
    id: typeof row.id === 'string' ? row.id : d.workspace.id,
    name: typeof row.name === 'string' ? row.name : d.workspace.name,
    invite_domains: Array.isArray(row.invite_domains)
      ? (row.invite_domains as string[])
      : d.workspace.invite_domains,
    board_creation:
      row.board_creation === 'admins' ||
      row.board_creation === 'team_admins' ||
      row.board_creation === 'everyone'
        ? row.board_creation
        : d.workspace.board_creation,
  };
};

/** The display columns an unknown invite needs (never the token — A2). */
const INVITE_DISPLAY_COLUMNS = 'id, email, role, status, created_at, expires_at';

async function readInviteDisplay(id: string): Promise<Invite | null> {
  const client = browserClient();
  if (!client) return null;
  try {
    const { data } = await client
      .from('workspace_invites')
      .select(INVITE_DISPLAY_COLUMNS)
      .eq('id', id)
      .maybeSingle();
    const row = data as {
      id: string;
      email: string;
      role: InviteRole;
      status: string;
      created_at: string;
      expires_at: string;
    } | null;
    // null: non-admin (RLS) or revoked mid-read — the UI assumes nothing.
    if (!row || row.status !== 'pending') return null;
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      token: '',
      created_at: row.created_at,
      expires_at: typeof row.expires_at === 'string' ? row.expires_at : '',
    };
  } catch {
    return null;
  }
}

async function applyInviteNotice(
  d: WorkspaceDetail,
  op: string,
  id: string,
  row: Record<string, unknown> | null,
): Promise<void> {
  if (op === 'delete') {
    d.invites = d.invites.filter((i) => i.id !== id);
    return;
  }
  const status = typeof row?.status === 'string' ? row.status : 'pending';
  if (status !== 'pending') {
    d.invites = d.invites.filter((i) => i.id !== id);
    return;
  }
  const role = row && typeof row.role === 'string' ? (row.role as InviteRole) : null;
  const known = d.invites.find((i) => i.id === id);
  if (known) {
    if (role && known.role !== role) {
      d.invites = d.invites.map((i) => (i.id === id ? { ...i, role } : i));
    }
    return;
  }
  // Unknown invite: the ONE targeted display read (email columns; RLS
  // answers nothing for a non-admin). The token is never selected.
  const display = await readInviteDisplay(id);
  if (display && !d.invites.some((i) => i.id === id)) {
    d.invites = [...d.invites, display].sort(
      (a, b) => +new Date(a.created_at) - +new Date(b.created_at),
    );
  }
}

const patchBoardRow = (
  d: WorkspaceDetail,
  row: Record<string, unknown> | null,
  op: string,
): void => {
  // The workspace-topic board notice is id-only (0132): the row here is
  // the transport's targeted read — null means the viewer cannot see the
  // board (a private one) or it is gone. Either way it leaves the lists:
  // visibility-shaped, nothing is assumed (D2).
  const id = typeof row?.id === 'string' ? row.id : null;
  if (!row || !id) return;
  const name = typeof row.name === 'string' ? row.name : '';
  const retiredAt = typeof row.retired_at === 'string' ? row.retired_at : null;
  d.boards = d.boards.filter((b) => b.id !== id);
  d.retiredBoards = d.retiredBoards.filter((b) => b.id !== id);
  if (retiredAt) {
    d.retiredBoards = [...d.retiredBoards, { id, name, retired_at: retiredAt }].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  } else if (op !== 'delete') {
    d.boards = [...d.boards, { id, name }].sort((a, b) => a.name.localeCompare(b.name));
  }
};

const rebuildBoardAccess = (d: WorkspaceDetail, boardId: string, rows: unknown): void => {
  const next: Record<string, 'edit' | 'view'> = {};
  for (const [key, value] of Object.entries(d.access)) {
    if (!key.startsWith(`${boardId}:`)) next[key] = value;
  }
  for (const row of (Array.isArray(rows) ? rows : []) as Array<{
    user_id?: unknown;
    access?: unknown;
  }>) {
    if (typeof row.user_id !== 'string') continue;
    if (row.access !== 'edit' && row.access !== 'view') continue;
    next[`${boardId}:${row.user_id}`] = row.access;
  }
  d.access = next;
};

const rebuildTeamAccess = (d: WorkspaceDetail, boardId: string, rows: unknown): void => {
  const grants: { teamId: string; access: 'edit' | 'view' }[] = [];
  for (const row of (Array.isArray(rows) ? rows : []) as Array<{
    team_id?: unknown;
    access?: unknown;
  }>) {
    if (typeof row.team_id !== 'string') continue;
    if (row.access !== 'edit' && row.access !== 'view') continue;
    grants.push({ teamId: row.team_id, access: row.access });
  }
  d.teamAccess = { ...d.teamAccess, [boardId]: grants };
};

/** THE fold: one transport row batch → the fork's detail. Full rows and
 *  the transport's notice-read results both arrive here as rows. The
 *  composite access reads (board_access / board_team_access) deliver one
 *  row event PER ROW of the board's visibility re-read — they are
 *  grouped by board first, so the rebuild sees the burst's full set and
 *  never wipes siblings (the read IS the visibility-shaped answer,
 *  ADR-0003). */
function applyRows(fork: Fork, rows: RtRowEvent[], options: WorkspaceRtOptions): boolean {
  let touched = false;
  let needsSnapshot = false;
  const accessGroups = new Map<string, Record<string, unknown>[]>();
  const teamAccessGroups = new Map<string, Record<string, unknown>[]>();
  for (const event of rows) {
    if (event.entity === 'board_access') {
      if (event.row) {
        const group = accessGroups.get(event.id) ?? [];
        group.push(event.row);
        accessGroups.set(event.id, group);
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
      case 'workspace_member': {
        if (op === 'delete') {
          const userId = typeof row?.user_id === 'string' ? row.user_id : null;
          if (!userId) break;
          const d = fork.detail;
          d.members = d.members.filter((m) => m.user_id !== userId);
          const next: Record<string, 'edit' | 'view'> = {};
          for (const [key, value] of Object.entries(d.access)) {
            if (!key.endsWith(`:${userId}`)) next[key] = value;
          }
          d.access = next;
          if (userId === options.meId()) {
            fork.detail.myRole = null;
            options.onSelfRemoved?.();
          }
          touched = true;
        } else if (row) {
          const before = fork.detail.myRole;
          if (upsertMember(fork.detail, row)) needsSnapshot = true;
          if (typeof row.user_id === 'string' && row.user_id === options.meId()) {
            fork.detail.myRole =
              typeof row.role === 'string' ? (row.role as WorkspaceRole) : before;
          }
          touched = true;
        }
        break;
      }
      case 'profile':
        if (row) {
          patchMemberDisplay(fork.detail, row);
          touched = true;
        }
        break;
      case 'team': {
        if (op === 'delete') {
          const id = typeof row?.id === 'string' ? row.id : null;
          if (!id) break;
          fork.detail.teams = fork.detail.teams.filter((t) => t.id !== id);
          fork.detail.deactivatedTeams = fork.detail.deactivatedTeams.filter((t) => t.id !== id);
          for (const key of Object.keys(fork.detail.teamAccess)) {
            fork.detail.teamAccess[key] = fork.detail.teamAccess[key].filter(
              (g) => g.teamId !== id,
            );
          }
        } else if (row) {
          upsertTeam(fork.detail, row);
        } else break;
        touched = true;
        break;
      }
      case 'team_member':
        if (row) {
          patchTeamMember(fork.detail, row);
          touched = true;
        }
        break;
      case 'tag': {
        const id = typeof row?.id === 'string' ? row.id : null;
        if (!id) break;
        const d = fork.detail;
        const rest = d.tags.filter((t) => t.id !== id);
        if (op !== 'delete' && row) {
          rest.push({
            id,
            name: typeof row.name === 'string' ? row.name : '',
            description: typeof row.description === 'string' ? row.description : '',
          });
          rest.sort((a, b) => a.name.localeCompare(b.name));
        }
        d.tags = rest;
        touched = true;
        break;
      }
      case 'workspace':
        if (row) {
          patchWorkspaceRow(fork.detail, row);
          touched = true;
        }
        break;
      case 'board':
        patchBoardRow(fork.detail, row, op);
        touched = true;
        break;
      case 'workspace_invite': {
        // The invite fold awaits its display read — applied out of band,
        // the version bump below still covers it (the landing merges
        // after the read settles).
        void applyInviteNotice(fork.detail, op, event.id, row).then(() => bump(fork));
        touched = true;
        break;
      }
      default:
        break; // feed (routed to onFeedChanged), event rows, unknown — not detail
    }
  }
  // The grouped composite reads: one rebuild per board per burst.
  for (const [boardId, group] of accessGroups) {
    if (!UUID.test(boardId)) continue;
    rebuildBoardAccess(fork.detail, boardId, group);
    // The viewer's OWN row for a board the detail doesn't list is a grant
    // that just made the board visible (#123): the access map alone
    // cannot carry that — the board's name and the boards list the lock
    // context reconciles against come from the snapshot. The caller
    // re-reads it once (the v1 stream re-read the whole detail here).
    const me = options.meId();
    if (
      me &&
      group.some((row) => row.user_id === me) &&
      !fork.detail.boards.some((b) => b.id === boardId)
    ) {
      needsSnapshot = true;
    }
    touched = true;
  }
  for (const [boardId, group] of teamAccessGroups) {
    if (!UUID.test(boardId)) continue;
    rebuildTeamAccess(fork.detail, boardId, group);
    touched = true;
  }
  if (touched) bump(fork);
  return needsSnapshot;
}

// ── the source ───────────────────────────────────────────────────────────

/** The coalescing window for the join/grant snapshot read — roughly the
 *  board fold's burst window, short enough to stay inside the <1s grant bar. */
const SNAPSHOT_BURST_MS = 80;

export function createWorkspaceRt(options: WorkspaceRtOptions): WorkspaceRt {
  const forks = new Map<string, Fork>();

  const forkFor = (key: string): Fork | null => {
    if (!UUID.test(key)) return null;
    let fork = forks.get(key);
    if (!fork) {
      fork = { detail: cloneDetail(EMPTY_DETAIL), version: 0, waiters: [] };
      forks.set(key, fork);
    }
    return fork;
  };

  const transport: RtTransport = createRtTransport({
    enabled: (scope) => scope.kind === 'workspace',
    onFoldEvents: () => {}, // workspace surfaces fold through the fork, not the board fold
    onRows: (rows) => {
      const key = options.workspaceId();
      const fork = forks.get(key);
      if (fork && applyRows(fork, rows, options)) scheduleSnapshot(key);
    },
    onFeedChanged: () => options.onFeedChanged?.(),
    catchUp: (scope) => {
      // D3: a revision gap = ONE resnapshot via the existing snapshot
      // path (the same shape the board surface's catch-up takes).
      if (scope.kind !== 'workspace') return;
      return resnapshot(scope.id);
    },
  });

  // Topic-version rotation rides the durable poll's rhythm (A4: versions
  // are trigger-bumped; the poll is the truth).
  const pollTimer = setInterval(() => void transport.poll(), POLL_MS);

  // A join or a grant needs fields the row events don't carry (a member's
  // name and avatar; a newly visible board's name). One snapshot read
  // answers a whole burst of them, and any other resnapshot (the revision
  // catch-up) supersedes a pending one — it reads the same state.
  let snapshotTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleSnapshot = (key: string) => {
    clearTimeout(snapshotTimer);
    snapshotTimer = setTimeout(() => void resnapshot(key), SNAPSHOT_BURST_MS);
  };

  const resnapshot = async (key?: string): Promise<void> => {
    clearTimeout(snapshotTimer);
    const wsId = key ?? options.workspaceId();
    if (!UUID.test(wsId)) return;
    const fork = forkFor(wsId);
    if (!fork) return;
    const snapshot = await getWorkspaceSnapshot(wsId).catch(() => null);
    if (!snapshot || !forks.has(wsId)) return;
    fork.detail = snapshot;
    bump(fork);
  };

  const source = (key: string): CancellableStream<WorkspaceDetail> => {
    const fork = forkFor(key);
    if (!fork) return cancellable({ async *[Symbol.asyncIterator]() {} });
    const scope = { kind: 'workspace' as const, id: key };
    transport.acquire(scope);
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      bump(fork); // settle the parked waiter so the generator can return
    };
    const generator = async function* (): AsyncGenerator<WorkspaceDetail> {
      try {
        // The wake cursor, captured BEFORE any yield: everything that
        // bumps the fork while the consumer processes a landing must be
        // visible to the next pull (a cursor read after a yield would
        // miss a bump that already fired — the lost wakeup).
        let seen = fork.version;
        // Cold paint (ADR-2): the shared ws-detail cache fills while the
        // snapshot fetch is in flight — the same seed the v1 stream's
        // cachedStream wrapper provides.
        const cached = await cacheGet<WorkspaceDetail>(`ws-detail:${key}`);
        if (cancelled) return;
        if (cached && cached.workspace.id) {
          fork.detail = cached;
          seen = fork.version;
          yield cloneDetail(cached);
        }
        const snapshot = await getWorkspaceSnapshot(key).catch(() => null);
        if (cancelled) return;
        if (!snapshot) return; // not a member — the engine's not-a-member state
        fork.detail = snapshot;
        cachePut(`ws-detail:${key}`, snapshot);
        seen = fork.version;
        yield cloneDetail(snapshot);
        // Live: every fold lands as a durable emission. The waiter parks
        // the generator exactly like the v1 stream parks on its channel.
        while (!cancelled) {
          if (fork.version === seen) {
            await new Promise<void>((resolve) => fork.waiters.push(resolve));
          }
          if (cancelled) return;
          seen = fork.version;
          yield cloneDetail(fork.detail);
        }
      } finally {
        transport.release(scope);
        const held = forks.get(key);
        if (held === fork) forks.delete(key);
      }
    };
    const stream = cancellable(generator(), cancel);
    return stream;
  };

  return {
    streamSource: (key) => source(key),
    catchUp: () => resnapshot(),
    adopt: (snapshot) => {
      const key = snapshot.workspace.id;
      const fork = forks.get(key);
      if (!fork) return;
      fork.detail = snapshot;
      bump(fork);
    },
    status: () => (connectivity() === 'offline' ? 'closed' : 'connected'),
    dispose: () => {
      clearInterval(pollTimer);
      clearTimeout(snapshotTimer);
      transport.dispose();
      forks.clear();
    },
  };
}
