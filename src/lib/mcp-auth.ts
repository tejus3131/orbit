// The MCP consent flow's server side: the /mcp/authorize page calls
// approveMcpClient when the user clicks Allow. This is the browser half
// of the OAuth-style flow (card #16) — the edge function owns discovery
// and the token exchange; this only mints the one-time authorization
// code, after the user has seen exactly who is asking.
//
// Validation mirrors the edge function's /token checks: client_id and
// redirect_uri must match at exchange time, and the PKCE S256 challenge
// is stored with the code — the app never sees the verifier.
import { createHash, randomBytes } from 'node:crypto';

import { query } from '@solidjs/router';
import { getRequestEvent } from '@solidjs/web';

import { createSupabaseRequestClient } from '../server/supabase';
import { requireUser, requireFreshUser } from './require-user';
import { offlineRead } from './offline-query';

import {
  capSelection,
  normalizeSelection,
  selectionToWorkspaceOps,
  type PermissionSelection,
  type WorkspaceCap,
} from './mcp-permissions';
import { isSafeRedirectUri } from './mcp-redirect';

export type McpAuthorizeInput = {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  challengeMethod: string;
  state?: string | null;
  /** The org → entity → action permission selection. */
  permissions?: PermissionSelection;
  /** What the user named this connection — lands on the token. */
  connectionName?: string;
};
/** Signed-in check for the consent page's gate (round-3: the page used
 * to render fully signed-out and only fail on Allow). */
export async function mcpAuthSignedIn(): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  return Boolean(await requireUser(supabase));
}

/**
 * The workspaces the consent/connections pages offer (and the user belongs
 * to), with what the user can be offered in each: their role, and whether
 * this workspace allows THEM to create boards (role + board_creation
 * policy + team-admin).
 */
export type WorkspaceChoice = {
  id: string;
  name: string;
  role: 'member' | 'admin' | 'owner';
  board_creation: string;
  is_team_admin: boolean;
};

export const readMyWorkspaceChoices = query(async (): Promise<WorkspaceChoice[]> => {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return [];
  // ONLY MY OWN membership rows. RLS deliberately exposes every peer's
  // membership row (the roster needs it) — without this filter the
  // picker rendered one dropdown per MEMBER (a 3-member workspace showed
  // 3 dropdowns), and the cap could take another member's role.
  const { data } = await supabase
    .from('workspace_members')
    .select('workspace_id, role, workspaces(name, board_creation)')
    .eq('user_id', user.id)
    .order('created_at');
  const rows = (data ?? []) as {
    workspace_id: string;
    role: string;
    workspaces: { name: string | null; board_creation: string | null } | null;
  }[];
  // Team-admin per workspace: my admin seats on teams of those workspaces
  // (workspace_members has no relation to team_members — a second query).
  const { data: adminSeats } = user
    ? await supabase
        .from('team_members')
        .select('teams(workspace_id)')
        .eq('user_id', user.id)
        .eq('role', 'admin')
    : { data: null };
  const teamAdminOf = new Set(
    ((adminSeats ?? []) as { teams: { workspace_id: string | null } | null }[])
      .map((seat) => seat.teams?.workspace_id)
      .filter((id): id is string => Boolean(id)),
  );
  return rows.map((row) => ({
    id: row.workspace_id,
    name: (row.workspaces?.name ?? 'Workspace') as string,
    role: (row.role === 'owner' || row.role === 'admin' ? row.role : 'member') as
      'member' | 'admin' | 'owner',
    board_creation: (row.workspaces?.board_creation ?? 'team_admins') as string,
    is_team_admin: teamAdminOf.has(row.workspace_id),
  }));
}, 'my-ws-choices');

/**
 * The choices read, wrapped with the offline contract (#261): network
 * first, the saved copy on a transport failure — the connection page's
 * permission picker paints from it offline. No secrets ride the answer
 * (ids, names, roles and policies only), so the saved copy is safe to
 * keep on the device.
 */
export function listMyWorkspaceChoices(): Promise<WorkspaceChoice[]> {
  return offlineRead('my-ws-choices', () => readMyWorkspaceChoices(), []);
}

/** Consent granted: mint a single-use authorization code and hand back
 * the redirect that carries it (with the caller's state, if any). */
export async function approveMcpClient(input: McpAuthorizeInput): Promise<{ redirectTo: string }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (agent-connection consent): a revoked session is refused
  // at once, so this one asks Supabase instead of verifying locally.
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');

  const clientId = String(input.clientId ?? '')
    .trim()
    .slice(0, 100);
  const redirectUri = String(input.redirectUri ?? '').trim();
  const codeChallenge = String(input.codeChallenge ?? '').trim();
  const challengeMethod = String(input.challengeMethod ?? 'S256').trim();
  const state = input.state ? String(input.state).slice(0, 2000) : null;
  // The compartmentalization: only workspaces the user actually belongs
  // to can be granted, and an empty selection means account-wide.
  // The permission selection: org → entity → action, normalized (writes
  // imply reads) and validated against real memberships before storing.
  const normalized = normalizeSelection(input.permissions ?? { workspaces: {}, account: {} });
  const wantedWorkspaceIds = Object.keys(normalized.workspaces);
  const caps: Record<string, WorkspaceCap> = {};
  if (wantedWorkspaceIds.length > 0) {
    const { data: mine } = await supabase
      .from('workspace_members')
      .select('workspace_id, role, workspaces(board_creation)')
      .eq('user_id', user.id)
      .in('workspace_id', wantedWorkspaceIds);
    const memberRows = (mine ?? []) as {
      workspace_id: string;
      role: string;
      workspaces: { board_creation: string | null } | null;
    }[];
    // My team-admin seats, for the team_admins board-creation policy.
    // The fresh user is already verified above — no second auth call.
    const { data: adminSeats } = await supabase
      .from('team_members')
      .select('teams(workspace_id)')
      .eq('user_id', user.id)
      .eq('role', 'admin')
      .in('teams.workspace_id', wantedWorkspaceIds);
    const teamAdminOf = new Set(
      ((adminSeats ?? []) as { teams: { workspace_id: string | null } | null }[])
        .map((seat) => seat.teams?.workspace_id)
        .filter((id): id is string => Boolean(id)),
    );
    for (const row of memberRows) {
      const boardCreation = row.workspaces?.board_creation ?? 'team_admins';
      const role = (row.role === 'owner' || row.role === 'admin' ? row.role : 'member') as
        'member' | 'admin' | 'owner';
      caps[row.workspace_id] = {
        role,
        canCreateBoards:
          role === 'owner' ||
          role === 'admin' ||
          boardCreation === 'everyone' ||
          (boardCreation === 'team_admins' && teamAdminOf.has(row.workspace_id)),
      };
    }
    const granted = new Set(Object.keys(caps));
    if (wantedWorkspaceIds.some((id) => !granted.has(id))) {
      throw new Error('You are not a member of the selected workspace(s).');
    }
  }
  // Server-side cap: a crafted request can never grant above what the user
  // can do themselves (role + board-creation gate).
  const capped = capSelection(normalized, caps);
  const workspaceOps = selectionToWorkspaceOps(capped);

  if (!clientId || !redirectUri || !codeChallenge) {
    throw new Error('This authorization request is incomplete — ask the client to retry.');
  }
  if (!isSafeRedirectUri(redirectUri)) {
    throw new Error(
      'The redirect address must be https, http on localhost, or an app callback (e.g. cursor://).',
    );
  }
  if (challengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
    throw new Error('This authorization request must use PKCE (S256) — ask the client to retry.');
  }

  // The connection's name: user-chosen on the consent page, bounded and
  // trimmed; the edge mints it onto the token (falling back to a default).
  const connectionName =
    String(input.connectionName ?? '')
      .trim()
      .slice(0, 80) || null;

  const code = `mcp_${randomBytes(24).toString('hex')}`;
  const codeHash = createHash('sha256').update(code).digest('hex');
  const { error } = await supabase.from('mcp_auth_codes').insert({
    code_hash: codeHash,
    user_id: user.id,
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: codeChallenge,
    challenge_method: 'S256',
    connection_name: connectionName,
    workspace_ops: workspaceOps,
  });
  if (error) throw new Error(error.message);

  const target = new URL(redirectUri);
  target.searchParams.set('code', code);
  if (state) target.searchParams.set('state', state);
  // RFC 9207 mix-up defence (MCP 2026-07-28, SEP-2468): name the issuer
  // on the callback. It is this app's origin — the same value the
  // /.well-known/oauth-authorization-server route serves as `issuer`,
  // which also advertises authorization_response_iss_parameter_supported.
  const requestUrl = getRequestEvent()?.request.url;
  if (requestUrl) target.searchParams.set('iss', new URL(requestUrl).origin);
  return { redirectTo: target.toString() };
}
