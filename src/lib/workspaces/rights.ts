// What a role lets you start from the UI. The database decides for real
// (RLS and the per-op functions); this only hides buttons that would fail.
import type { MyWorkspace } from './types';

/** Owners and admins always; team admins and members per the setting. */
export function mayCreateBoard(workspace: MyWorkspace | undefined): boolean {
  if (!workspace) return false;
  if (workspace.role === 'owner' || workspace.role === 'admin') return true;
  if (workspace.board_creation === 'everyone') return true;
  return workspace.board_creation === 'team_admins' && workspace.team_admin_of.length > 0;
}
