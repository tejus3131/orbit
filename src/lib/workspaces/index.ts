// The workspace layer's public surface (card #137's domain split): each
// area lives in its own module; every `~/lib/workspaces` import resolves
// here, unchanged. RLS is the security layer for every row op; the
// server functions add the human rules on top.
export type {
  Invite,
  InviteRole,
  Member,
  MyWorkspace,
  TeamView,
  WorkspaceDetail,
  WorkspaceRole,
} from './types';
export { WORKSPACE_COOKIE, EMPTY_DETAIL } from './types';

export {
  getMyWorkspaces,
  getWorkspaceDetail,
  getWorkspaceRevision,
  getWorkspaceSnapshot,
  myProfileForRelay,
} from './queries';

export { createRevisionGatedRefresh } from './revision-gate';
export { createDetailPollRefresh } from './poll';

export {
  switchWorkspace,
  reserveSwitchIntent,
  switchWorkspaceOrdered,
  enterWorkspaceOrdered,
  type SwitchOutcome,
} from './switch';

export {
  createWorkspace,
  renameWorkspace,
  updateBoardCreation,
  updateInviteDomains,
  saveWorkspaceColour,
  deleteWorkspace,
} from './settings';

export { inviteMember, revokeInvite, acceptInvite, previewInvite } from './invites';
export type { InvitePreview } from './invites';

export { updateMemberRole, leaveWorkspace, removeMember, setBoardAccess } from './members';
