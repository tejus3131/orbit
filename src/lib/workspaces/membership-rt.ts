// The membership watch on the rt v2 hub (card #296; it replaced the
// per-viewer `myMembershipWatch` producer). The page that mounts it owns
// the subscription: `stop` releases every channel with the route. The
// transport rides a dynamic import so none of it lands in the route's
// chunk (the same seam the dashboard and the inbox use).
export type MembershipRt = {
  /** Re-reconcile the held topics (the user or their workspaces moved). */
  sync: () => void;
  stop: () => void;
};

export function startMembershipRt(options: {
  meId: () => string | null;
  workspaceIds: () => string[];
  onChanged: () => void;
}): MembershipRt {
  let watch: import('../rt/user-watch').UserWatch | null = null;
  let stopped = false;
  void import('../rt/user-watch')
    .then(({ createUserWatch }) => {
      if (stopped) return;
      watch = createUserWatch({
        meId: options.meId,
        workspaceIds: options.workspaceIds,
        onMembership: options.onChanged,
      });
      watch.sync();
    })
    .catch(() => {
      // best effort — an unreachable chunk (offline) leaves the next
      // navigation's revalidation as the fallback
    });
  return {
    sync: () => watch?.sync(),
    stop: () => {
      stopped = true;
      watch?.dispose();
      watch = null;
    },
  };
}
