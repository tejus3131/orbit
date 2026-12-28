// ── mutations: invites ──────────────────────────────────────────────────────
// Invite by email (with the Resend side-channel when configured), revoke,
// and the token-accepting landing that joins the caller to the workspace.
import { getRequestEvent, redirect } from '@solidjs/web';
import { stringifySetCookie } from 'cookie';

import { createSupabaseRequestClient, createSupabaseServiceClient } from '../../server/supabase';
import { requireFreshUser } from '../require-user';
import { friendlyError } from '../../server/friendly';
import { pushNotifications } from '../../server/notify';
import { orbitFromPostgrest, OrbitError } from '../errors/catalogue';
import { logError } from '../logger';
import { env } from 'virtual:solid-env/server';
import { brand } from '../brand';
import { signInHref } from '../next-path';
import { WORKSPACE_COOKIE, type InviteRole } from './types';
import { myRoleIn } from './current';

async function sendInviteEmail(to: string, workspaceName: string, acceptUrl: string) {
  if (!env.RESEND_API_KEY) return false;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.RESEND_FROM,
        to: [to],
        subject: `You're invited to "${workspaceName}" on ${brand.name}`,
        html: [
          '<div style="font-family:ui-sans-serif,system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px">',
          `<h2 style="margin:0 0 8px">You've been invited to <b>${escapeHtml(workspaceName)}</b> on ${brand.name}</h2>`,
          `<p style="color:#555;margin:0 0 20px">${brand.description}</p>`,
          `<a href="${acceptUrl}" style="display:inline-block;background:${brand.themeColor};color:#1b1a18;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600">Accept invitation</a>`,
          `<p style="color:#999;font-size:12px;margin-top:20px">Or paste this link: ${acceptUrl}</p>`,
          '</div>',
        ].join(''),
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Invite by email. Re-inviting the same email resets the row to pending with
 * a fresh window; the accept link is unchanged. Returns the invite row (id/token for instant relays) plus
 * the accept link so the UI can show a copyable fallback when email isn't
 * configured.
 */
export async function inviteMember(input: {
  workspaceId: string;
  email: string;
  role: InviteRole;
}): Promise<{
  acceptUrl: string;
  emailed: boolean;
  id: string;
  token: string;
  createdAt: string;
  expiresAt: string;
}> {
  'use server';
  const email = String(input.email ?? '')
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address');
  }
  const role: InviteRole = input.role === 'admin' ? 'admin' : 'member';

  const supabase = createSupabaseRequestClient();
  // Sensitive (an invite, and the email→user lookup below runs on the
  // service client): verified against Supabase Auth so a revoked session
  // is refused at once — before the role check, so a signed-out caller
  // hears "sign in", not the role error (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  const myRole = await myRoleIn(supabase, input.workspaceId);
  if (myRole !== 'owner' && myRole !== 'admin') {
    throw new Error('Only owners and admins can invite people');
  }

  const { data: workspace } = await supabase
    .from('workspaces')
    .select('name, invite_domains')
    .eq('id', input.workspaceId)
    .maybeSingle();

  // Domain allowlist: when set, only these domains may be invited.
  const allowlist = (workspace?.invite_domains ?? []).filter(Boolean);
  if (allowlist.length > 0) {
    const domain = email.split('@')[1]?.toLowerCase() ?? '';
    if (!allowlist.includes(domain)) {
      throw new Error(`Only addresses at ${allowlist.join(', ')} can be invited to this workspace`);
    }
  }

  // Reset-or-create: the unique (workspace_id, email) makes re-invites reuse
  // the row (same token), back to pending.
  // Already a member? Say so instead of sending a doomed invite.
  // The email→user lookup needs the service client: profiles are only
  // readable for people you SHARE a workspace with, and the invite target
  // by definition isn't a member yet — the user-scoped read always came
  // back null here, which silently skipped the invite notification.
  const admin = createSupabaseServiceClient();
  const { data: profile } = await admin
    .from('accounts')
    .select('id')
    .eq('email', email)
    .maybeSingle();
  if (profile?.id) {
    const { data: member } = await supabase
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', input.workspaceId)
      .eq('user_id', profile.id)
      .maybeSingle();
    if (member) throw friendlyError('That person is already in this workspace');
  }

  // The seven-day acceptance window (0099): a fresh invite arms it from
  // now, and so does every re-invite — the upsert below reuses the row,
  // and an explicit expires_at is what makes the conflict arm re-arm it
  // (PostgREST's upsert SET only covers the columns in the payload).
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: invite, error } = await supabase
    .from('workspace_invites')
    .upsert(
      {
        workspace_id: input.workspaceId,
        email,
        role,
        status: 'pending',
        invited_by: user.id,
        expires_at: expiresAt,
      },
      { onConflict: 'workspace_id,email' },
    )
    .select('id, token, created_at, expires_at')
    .single();
  // The creation limits (0118) refuse through the catalogue: rethrow as
  // an OrbitError so the person sees the plain-words message (and the
  // retryable code rides along) instead of the sanitised generic page.
  if (error || !invite) {
    throw (
      orbitFromPostgrest(error) ?? new Error(error?.message ?? 'Could not create the invitation')
    );
  }

  // The in-app half of the invite: existing users hear about it in the
  // bell too (email still goes out separately when configured). The
  // row itself is written by the database (notify_workspace_invite,
  // 0111), derived from the invite row; this only adds the web push.
  if (profile?.id) {
    try {
      const { error: notifyError } = await supabase.rpc('notify_workspace_invite', {
        p_workspace_id: input.workspaceId,
        p_email: email,
      });
      if (notifyError) throw notifyError;
      const acceptUrl = `${new URL(getRequestEvent()?.request.url ?? 'http://localhost:3000').origin}/invite/${invite.token}`;
      await pushNotifications([
        {
          userId: profile.id,
          kind: 'invite',
          actorId: user.id,
          body: workspace?.name ?? 'a workspace',
          href: acceptUrl,
        },
      ]);
    } catch (notifyError) {
      logError('invites', 'invite_notification_failed', notifyError);
    }
  }

  const origin = new URL(getRequestEvent()?.request.url ?? 'http://localhost:3000').origin;
  const acceptUrl = `${origin}/invite/${invite.token}`;
  const emailed = await sendInviteEmail(email, workspace?.name ?? 'a workspace', acceptUrl);
  return {
    acceptUrl,
    emailed,
    id: invite.id,
    token: invite.token,
    createdAt: invite.created_at,
    expiresAt: invite.expires_at,
  };
}

export async function revokeInvite(inviteId: string): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (revoking an invite): verified against Supabase Auth so a
  // revoked session is refused at once — RLS alone would still honor the
  // token for up to 1 hour (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  // One write path (ADR-5): RLS stays the whole rule (ws owners/admins);
  // the op only turns the old silent zero-row delete into an honest
  // NOT_FOUND — revoking a vanished invite now says so instead of
  // pretending it worked.
  const { error } = await supabase.rpc('mcp_revoke_invite', {
    p_user_id: user.id,
    p_arg: { invite_id: inviteId } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error(error.message);
  return true;
}

export type InvitePreview =
  | { state: 'ok'; workspace: string; inviter: string | null; role: InviteRole; email: string }
  /** Not this caller's to read, or no longer usable: accepting says why. */
  | { state: 'refused' };

/** What an invitation offers, read before accepting it. Names leave the
 *  server only for the invited address, on a live invite: the same binding
 *  accept_workspace_invite enforces (0099). */
export async function previewInvite(token: string): Promise<InvitePreview> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireFreshUser(supabase);
  if (!user) throw redirect(signInHref(`/invite/${encodeURIComponent(token)}`));
  // Service reads: a person not yet in the workspace can see neither its
  // name nor the inviter's under RLS.
  const service = createSupabaseServiceClient();
  const { data: invite, error } = await service
    .from('workspace_invites')
    .select('workspace_id, role, email, status, expires_at, invited_by')
    .eq('token', token)
    .maybeSingle();
  // Fail closed: an unreadable invite must not fall through to a join.
  if (error) throw friendlyError('Could not open the invitation — try again in a moment');
  if (
    !invite ||
    invite.status !== 'pending' ||
    invite.email.toLowerCase() !== (user.email ?? '').toLowerCase() ||
    new Date(invite.expires_at).getTime() < Date.now()
  ) {
    return { state: 'refused' };
  }
  const [workspace, inviter] = await Promise.all([
    service.from('workspaces').select('name').eq('id', invite.workspace_id).maybeSingle(),
    invite.invited_by
      ? service.from('teams').select('name').eq('id', invite.invited_by).maybeSingle()
      : null,
  ]);
  if (workspace.error || !workspace.data) {
    throw friendlyError('Could not open the invitation — try again in a moment');
  }
  return {
    state: 'ok',
    workspace: workspace.data.name,
    inviter: inviter?.data?.name ?? null,
    role: invite.role as InviteRole,
    email: invite.email,
  };
}

/** Accept an invitation with its token; lands the user on the workspace.
 * daysSinceInvite (the invite_accepted behavior event's property) is the
 * invite's age in whole days, read server-side because the accepter
 * cannot see invite rows; null when the timestamp could not be read. */
export async function acceptInvite(token: string): Promise<{
  workspaceId: string;
  daysSinceInvite: number | null;
}> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive (accepting an invite): verified against Supabase Auth so a
  // revoked session is refused at once (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) {
    // Sign-in first; the invite page keeps the token in the URL. Both the
    // token segment and the whole `next` are encoded — a raw `&` or `#` in
    // the token would otherwise split or truncate the return path.
    throw redirect(signInHref(`/invite/${encodeURIComponent(token)}`));
  }
  const { data, error } = await supabase.rpc('accept_workspace_invite', { p_token: token });
  if (error || !data) {
    // The refusal reasons are catalogue codes (0099): the wrong account
    // (FORBIDDEN, with a masked hint of the invited address), the expiry
    // (PRECONDITION) and the allowlist re-check (FORBIDDEN, no hint).
    // Copy is written here so each case says what to do next — and it
    // travels as an OrbitError, whose name is the catalogue handle: the
    // invite page keys its state on the code. Anything else keeps the
    // not-found text this surface always showed.
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'FORBIDDEN') {
      const hint = orbit.detail?.email_hint;
      throw new OrbitError(
        'FORBIDDEN',
        typeof hint === 'string'
          ? `This invite was sent to ${hint} — sign in with that account to accept it.`
          : 'This workspace no longer allows your email domain — ask an admin to allow it.',
      );
    }
    if (orbit?.code === 'PRECONDITION') {
      throw new OrbitError('PRECONDITION', 'This invite has expired — ask an admin to resend it.');
    }
    throw orbit ?? new Error('That invite is invalid, revoked, or already used.');
  }
  // The invite's age at acceptance: invite rows are owner/admin reads
  // (RLS), so the timestamp is looked up server-side — only created_at
  // crosses the wire. Best effort on top of an accepted join: a failure
  // here must never fail the acceptance.
  let daysSinceInvite: number | null = null;
  try {
    const { data: invited } = await createSupabaseServiceClient()
      .from('workspace_invites')
      .select('created_at')
      .eq('token', token)
      .maybeSingle();
    const createdAt = (invited as { created_at?: string } | null)?.created_at;
    if (createdAt) {
      daysSinceInvite = Math.max(
        0,
        Math.round((Date.now() - new Date(createdAt).getTime()) / 86_400_000),
      );
    }
  } catch {
    // analytics-only — acceptance already succeeded
  }
  // Switch this device to the newly joined workspace.
  const event = getRequestEvent();
  event?.response.headers.append(
    'set-cookie',
    stringifySetCookie({
      name: WORKSPACE_COOKIE,
      value: String(data),
      path: '/',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 365,
    }),
  );
  return { workspaceId: String(data), daysSinceInvite };
}
