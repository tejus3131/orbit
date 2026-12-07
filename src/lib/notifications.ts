// Notifications — the team heartbeat: mentions, assignments, and comments
// on cards someone follows become rows addressed to them. The dashboard's
// Updates section reads the inbox; the app-level feed turns fresh rows
// into toasts + sound (Slack-style).
import { createSupabaseRequestClient } from '../server/supabase';
import { requireUser } from './require-user';
import { AuthRequiredError } from './auth-required';
import { logError } from './logger';
import { inviteTokenOf } from './invite-link';

type Client = ReturnType<typeof createSupabaseRequestClient>;

export type NotificationRow = {
  id: string;
  kind:
    | 'mention'
    | 'assignment'
    | 'comment'
    | 'access_request'
    | 'access_provided'
    | 'access_denied'
    | 'access_granted'
    | 'access_revoked'
    | 'role_changed'
    | 'chat'
    | 'team_added'
    | 'team_removed'
    | 'workspace_purged'
    | 'invite';
  card_id: string | null;
  board_id: string | null;
  actor_id: string | null;
  /** Who the row is ABOUT (the user an access request concerns). */
  subject_id: string | null;
  body: string | null;
  created_at: string;
  seen_at: string | null;
  actor_name: string | null;
  /** True when the notification came from an MCP connection (an agent). */
  agent?: boolean;
  /** The subject's CURRENT display name (access request rows). */
  subject_name: string | null;
  /** The TEAM a row is about, when it's a team request. */
  subject_team_id: string | null;
  subject_team_name: string | null;
  /** A direct click target (invites carry their accept URL). */
  href: string | null;
  card_number: number | null;
  card_title: string | null;
  board_name: string | null;
  /** The invite's LIVE status from workspace_invites (invite rows only,
   *  null elsewhere): the durable record behind the panel's Accepted
   *  badge. An accept from the email link or another device flips it
   *  here without this device answering anything (#140). */
  invite_status: 'pending' | 'accepted' | 'revoked' | null;
};

/** Resolve the invite rows' CURRENT status from workspace_invites
 *  (#140): the invite itself is the durable record of "already
 *  accepted" — an accept from the email link or another device flips
 *  it there, and the panel follows. The read runs under the caller's
 *  JWT; RLS (ws_invites_select) scopes it to the invitee's own rows. A
 *  failed read degrades to the pre-#140 state: only this device's own
 *  answers lock the row. */
async function attachInviteStatus(client: Client, rows: NotificationRow[]): Promise<void> {
  const tokens = [
    ...new Set(
      rows.flatMap((row) => {
        const token = row.kind === 'invite' ? inviteTokenOf(row) : null;
        return token ? [token] : [];
      }),
    ),
  ];
  if (tokens.length === 0) return;
  const { data, error } = await client
    .from('workspace_invites')
    .select('token, status')
    .in('token', tokens);
  if (error) {
    logError('notifications', 'invite_status_read_failed', error);
    return;
  }
  const byToken = new Map(
    (data ?? []).map((invite) => [invite.token, invite.status as NotificationRow['invite_status']]),
  );
  for (const row of rows) {
    if (row.kind !== 'invite') continue;
    const token = inviteTokenOf(row);
    if (token) row.invite_status = byToken.get(token) ?? null;
  }
}

/** The inbox read's shared SELECT + row mapping (getMyInbox, the live
 *  snapshot, and #225's older pages all ship the same display shape). */
const INBOX_SELECT =
  'id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body, created_at, seen_at, agent, href, actor_profile:profiles!notifications_actor_id_fkey(display_name), subject_profile:profiles!notifications_subject_id_fkey(display_name), subject_team:teams!notifications_subject_team_id_fkey(name), cards!card_id(number, title), boards!board_id(name)';

type InboxRaw = {
  id: string;
  kind: string;
  card_id: string | null;
  board_id: string | null;
  actor_id: string | null;
  subject_id: string | null;
  subject_team_id: string | null;
  body: string | null;
  created_at: string;
  seen_at: string | null;
  agent: boolean | null;
  href: string | null;
  actor_profile: { display_name: string | null } | null;
  subject_profile: { display_name: string | null } | null;
  subject_team: { name: string | null } | null;
  cards: { number: number | null; title: string | null } | null;
  boards: { name: string | null } | null;
};

function mapInboxRows(data: InboxRaw[]): NotificationRow[] {
  return data.map((row): NotificationRow => ({
    id: row.id,
    kind: row.kind as NotificationRow['kind'],
    card_id: row.card_id,
    board_id: row.board_id,
    actor_id: row.actor_id,
    subject_id: row.subject_id ?? null,
    subject_team_id: row.subject_team_id ?? null,
    href: row.href ?? null,
    invite_status: null,
    subject_team_name: row.subject_team?.name ?? null,
    body: row.body,
    created_at: row.created_at,
    seen_at: row.seen_at,
    agent: row.agent ?? false,
    actor_name: row.actor_profile?.display_name ?? null,
    subject_name: row.subject_profile?.display_name ?? null,
    card_number: row.cards?.number ?? null,
    card_title: row.cards?.title ?? null,
    board_name: row.boards?.name ?? null,
  }));
}

/** My inbox with everything a row's display needs (actor, card, board). */
export async function getMyInbox(): Promise<NotificationRow[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  const { data, error } = await supabase
    .from('notifications')
    .select(INBOX_SELECT)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  const rows = mapInboxRows((data ?? []) as InboxRaw[]);
  await attachInviteStatus(supabase, rows);
  return rows;
}

/** One older inbox page (#225): the newest `limit` (50) rows strictly
 *  BEFORE the cursor in (created_at, id) order — the composite cursor
 *  (both columns from the oldest row already loaded) keeps a
 *  same-instant fan-out (one transaction's rows share created_at) from
 *  straddling a page boundary: `created_at.lt` alone would skip the
 *  rest of that instant's group. */
export async function getMyInboxPage(
  before: { createdAt: string; id: string },
  limit = 50,
): Promise<NotificationRow[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  const { data, error } = await supabase
    .from('notifications')
    .select(INBOX_SELECT)
    .eq('user_id', user.id)
    .or(
      `and(created_at.eq."${before.createdAt}",id.lt."${before.id}"),created_at.lt."${before.createdAt}"`,
    )
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  const rows = mapInboxRows((data ?? []) as InboxRaw[]);
  await attachInviteStatus(supabase, rows);
  return rows;
}

/** Mark everything in my inbox read. */
export async function markInboxSeen(): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return;
  await supabase
    .from('notifications')
    .update({ seen_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .is('seen_at', null);
}

/** Mark one row read (a click-through). */
export async function markNotificationSeen(id: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  await supabase.from('notifications').update({ seen_at: new Date().toISOString() }).eq('id', id);
}

/** Opening a card = seeing everything about it: auto-mark-read. */
export async function markCardNotificationsSeen(cardId: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return;
  await supabase
    .from('notifications')
    .update({ seen_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .eq('card_id', cardId)
    .is('seen_at', null);
}

/** Opening a board = seeing its board-level rows (access granted, access
 *  provided, requests you were shown) — auto-mark-read. Card rows stay
 *  unread until the card itself is opened. */
export async function markBoardNotificationsSeen(boardId: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return;
  await supabase
    .from('notifications')
    .update({ seen_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .eq('board_id', boardId)
    .is('card_id', null)
    .is('seen_at', null);
}
