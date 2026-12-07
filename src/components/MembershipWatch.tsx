// The "my workspace disappeared" guard — mounted on pages that lack
// their own workspace-scoped stream (dashboard fallback, search, profile,
// user profile, docs). When one of my memberships vanishes (removed, left,
// or the workspace was deleted underneath me), the workspace + board
// queries revalidate everywhere; if the CURRENT workspace is gone, the
// page falls back to the workspace picker. Board/members/team pages
// feel membership loss through their own topics instead. Rides the rt v2
// hub (card #296): the personal topic for my own membership rows, the
// workspace topics for the workspace row (rename, policy).
import { createEffect, createMemo, onCleanup, onSettled } from 'solid-js';
import { useNavigate } from '@solidjs/router';

import { getMe } from '../lib/auth';
import { getMyWorkspaces } from '../lib/workspaces';
import { startMembershipRt, type MembershipRt } from '../lib/workspaces/membership-rt';
import { membershipChangedJourney } from '../lib/workspaces/membership-journey';

export function MembershipWatch() {
  const navigate = useNavigate();
  const me = createMemo(() => getMe());
  // The docs pages mount this for signed-out visitors too: the workspaces
  // read refuses them, so it only runs once there is a signed-in viewer.
  const workspaces = createMemo(() => (me()?.id ? getMyWorkspaces() : []));
  let rt: MembershipRt | null = null;
  onCleanup(() => rt?.stop());
  onSettled(() => {
    rt = startMembershipRt({
      meId: () => me()?.id ?? null,
      workspaceIds: () => (workspaces() ?? []).map((w) => w.id),
      onChanged: () => void membershipChangedJourney(navigate),
    });
  });
  // The topic set follows the viewer: a workspace joined mid-session is
  // acquired live, a left one released.
  createEffect(
    () => [me()?.id ?? null, (workspaces() ?? []).map((w) => w.id)] as const,
    () => rt?.sync(),
  );
  return null;
}
