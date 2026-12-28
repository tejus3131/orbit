// The workspace layer's shared vocabulary (the card #137 domain split):
// the role unions, the wire types the queries return, and the cookie
// name the client-side switch coordinator reads. Declarations only —
// client code imports the constant, so no server module may land here.
export type WorkspaceRole = 'owner' | 'admin' | 'member';
export type InviteRole = 'admin' | 'member';

export const WORKSPACE_COOKIE = 'ob_ws';

export type MyWorkspace = {
  id: string;
  name: string;
  role: WorkspaceRole;
  current: boolean;
  /** Who may create boards here (the GitHub org-style setting). */
  board_creation: 'admins' | 'team_admins' | 'everyone';
  /** The default hue everyone starts with (ADR-0035). */
  colour: number;
  /** This person's own hue here; null follows the default. */
  my_colour: number | null;
  /** Teams this user ADMINS in the workspace (creation targets). */
  team_admin_of: { id: string; name: string }[];
};

export type Member = {
  user_id: string;
  /** This account's person team in the workspace — what content points at. */
  person_id: string;
  role: WorkspaceRole;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
  created_at: string;
};

export type Invite = {
  id: string;
  email: string;
  role: InviteRole;
  token: string;
  created_at: string;
  expires_at: string;
};

export type WorkspaceDetail = {
  workspace: {
    id: string;
    name: string;
    invite_domains: string[];
    board_creation: 'admins' | 'team_admins' | 'everyone';
  };
  myRole: WorkspaceRole | null;
  members: Member[];
  invites: Invite[];
  boards: { id: string; name: string }[];
  access: Record<string, 'edit' | 'view'>; // `${boardId}:${userId}` → override
  /** The workspace's tag vocabulary (stable rows shared by all cards). */
  tags: { id: string; name: string; description: string }[];
  /** Teams: the org's grouping layer (name, members, per-board grants). */
  teams: TeamView[];
  /** Decommissioned teams — kept so old mentions resolve; reinstatable. */
  deactivatedTeams: { id: string; name: string; deactivated_at: string }[];
  /** Retired boards (#268) — read-only and off the dashboard; revivable. */
  retiredBoards: { id: string; name: string; retired_at: string }[];
  /** `${boardId}` → the teams with access to that board (and what level). */
  teamAccess: Record<string, { teamId: string; access: 'edit' | 'view' }[]>;
};

/** The empty detail both workspace routes seed their engine with —
 *  shared so a new WorkspaceDetail field can't drift between them. */
export const EMPTY_DETAIL: WorkspaceDetail = {
  workspace: { id: '', name: '', invite_domains: [], board_creation: 'team_admins' },
  myRole: null,
  members: [],
  invites: [],
  boards: [],
  access: {},
  tags: [],
  teams: [],
  deactivatedTeams: [],
  retiredBoards: [],
  teamAccess: {},
};

/** A team: who's on it (with their team role) and its identity. */
export type TeamView = {
  id: string;
  name: string;
  description: string;
  members: { user_id: string; role: 'admin' | 'member' }[];
};
