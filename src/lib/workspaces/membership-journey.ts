// The membership-changed journey (card #292, extracted from
// MembershipWatch so the dashboard's rt source runs the SAME journey):
// my membership row changed (joined, role change, removed), or a joined
// workspace's row did — revalidate every query the surfaces read, then
// fall back to the workspace picker only when no current workspace is
// left. People on OTHER workspaces stay exactly where they are.
import { revalidate, type Navigator } from '@solidjs/router';

import { getMyWorkspaces } from './queries';

export const membershipChangedJourney = async (navigate?: Navigator): Promise<void> => {
  revalidate('workspaces');
  revalidate('boards');
  // The MCP permission caps (role + board-creation policy) re-read too:
  // the consent and connection pages must not serve stale offerings
  // after a role change or a policy change.
  revalidate('my-ws-choices');
  const list = await getMyWorkspaces();
  if (navigate && !list.some((ws) => ws.current)) navigate('/home');
};
