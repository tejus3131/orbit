// Extracted from the members route (card #137): the store row a fresh
// (server-minted) invite paints — the shape mapping from the create
// result to the WorkspaceDetail invite. Pure code motion: the row is
// exactly what the route inlined; no behavior change.
import type { Invite, InviteRole } from '../../lib/workspaces';

export function inviteRow(
  result: { id: string; token: string; createdAt: string; expiresAt: string },
  email: string,
  role: InviteRole,
): Invite {
  return {
    id: result.id,
    email,
    role,
    token: result.token,
    created_at: result.createdAt,
    expires_at: result.expiresAt,
  };
}
