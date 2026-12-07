// The rt v2 replacement for the last browser `postgres_changes` bindings
// (card #296): the own-profile channel ThemeSync held and the
// `myMembershipWatch` producer MembershipWatch / the MCP connection page
// consumed. Both ride the data topics the hub already owns:
//   * `user:<uid>` (0134, 0139) — a member's OWN workspace_members change
//     (id-only notice, entity `workspace_member`) and the own-profile
//     notice (`user_profile`: theme, name, avatar, username changed).
//   * `workspace:<id>` — the full `workspace` row (rename, board-creation
//     policy): the viewer's workspaces, held only when the consumer asks
//     for them (`workspaceIds`).
// A notice carries no value (ADR-0030 D2): the consumer's own targeted,
// RLS-scoped read is the truth. One transport per watch; every channel
// shares the page's single browserClient() socket.
import { createRtTransport, type RtScope, type RtTransport } from './connection';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The quiet beat a burst of membership events coalesces behind. */
const QUIET_MS = 250;
/** Topic-version rotation rides a slow poll (the hub's A4 contract). */
const POLL_MS = 30_000;

export type UserWatchOptions = {
  /** The signed-in user (the personal topic's owner). Null: nothing held. */
  meId: () => string | null;
  /** The viewer's workspaces whose topic to hold for `workspace` row
   *  changes. Omit when only the personal topic matters (the theme sync). */
  workspaceIds?: () => string[];
  /** My membership changed (joined, role change, removed, workspace gone)
   *  or a held workspace's row did. Once per burst. */
  onMembership?: () => void;
  /** My own profile changed (any device). */
  onProfile?: () => void;
};

export type UserWatch = {
  /** Reconcile the held topics with the current user and workspaces. */
  sync: () => void;
  dispose: () => void;
};

export function createUserWatch(options: UserWatchOptions): UserWatch {
  const held = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const ping = (): void => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (!disposed) options.onMembership?.();
    }, QUIET_MS);
  };

  const transport: RtTransport = createRtTransport({
    enabled: (scope) =>
      scope.kind === 'user'
        ? scope.id === options.meId()
        : scope.kind === 'workspace' && (options.workspaceIds?.().includes(scope.id) ?? false),
    onFoldEvents: () => {},
    onRows: (rows) => {
      for (const row of rows) {
        // The personal topic's membership notice is MY row; the workspace
        // topic's roster rows (other people) are not this watch's.
        if (
          (row.entity === 'workspace_member' && row.topicKind === 'user') ||
          (row.entity === 'workspace' && row.topicKind === 'workspace')
        ) {
          ping();
          return;
        }
      }
    },
    onNotices: (notices) => {
      if (notices.some((n) => n.entity === 'user_profile')) options.onProfile?.();
    },
  });
  const pollTimer = setInterval(() => void transport.poll(), POLL_MS);

  const sync = (): void => {
    if (disposed) return;
    const next = new Set<string>();
    const me = options.meId();
    if (me && UUID.test(me)) next.add(`user:${me}`);
    if (options.onMembership) {
      for (const id of options.workspaceIds?.() ?? []) {
        if (UUID.test(id)) next.add(`workspace:${id}`);
      }
    }
    const scopeOf = (key: string): RtScope => {
      const [kind, id] = key.split(':') as [RtScope['kind'], string];
      return { kind, id };
    };
    for (const key of held) {
      if (!next.has(key)) {
        transport.release(scopeOf(key));
        held.delete(key);
      }
    }
    for (const key of next) {
      if (!held.has(key)) {
        held.add(key);
        transport.acquire(scopeOf(key));
      }
    }
  };

  return {
    sync,
    dispose: () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      clearInterval(pollTimer);
      transport.dispose();
      held.clear();
    },
  };
}
