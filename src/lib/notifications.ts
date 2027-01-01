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
    | 'reply'
    | 'assignment'
    | 'comment'
    | 'access_request'
    | 'access_provided'
    | 'access_denied'
    | 'access_granted'
    | 'access_revoked'
    | 'role_changed'
    | 'chat'
    | 'message'
    | 'team_added'
    | 'team_removed'
    | 'workspace_purged'
    | 'invite'
    | 'waiting'
    | 'finished';
  card_id: string | null;
  board_id: string | null;
  actor_id: string | null;
  /** Who the row is ABOUT (the user an access request concerns). */
  subject_id: string | null;
  body: string | null;
  created_at: string;
  seen_at: string | null;
  actor_name: string | null;
  /** Their picture; an older saved copy has none. */
  actor_photo?: string | null;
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
  /** The direct message or channel it is about; an older saved copy has none. */
  channel_id?: string | null;
  /** The channel's name; empty for a direct message. */
  channel_name?: string | null;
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
 *  snapshot, and #225's older pages all ship the same display shape). A
 *  notification carries nothing of its own: it points at the event that
 *  caused it, and the event names people by their team. */
const INBOX_SELECT =
  'id, created_at, seen_at, event:events!notifications_event_id_fkey!inner(kind, board_id, card_id, channel_id, agent, detail, actor:teams!events_actor_id_fkey(name, account_id, photo, account:accounts!teams_account_id_fkey(avatar_url)), about:teams!events_subject_fkey(id, name, kind, account_id), cards!events_card_id_fkey(number, title), boards!events_board_id_fkey(name), channels!events_channel_id_fkey(name))';

type InboxRaw = {
  id: string;
  created_at: string;
  seen_at: string | null;
  event: {
    kind: string;
    board_id: string | null;
    card_id: string | null;
    channel_id: string | null;
    agent: boolean | null;
    detail: { body?: string; href?: string } | null;
    actor: {
      name: string | null;
      account_id: string | null;
      photo: string | null;
      account: { avatar_url: string | null } | null;
    } | null;
    about: { id: string; name: string | null; kind: string; account_id: string | null } | null;
    cards: { number: number | null; title: string | null } | null;
    boards: { name: string | null } | null;
    channels: { name: string | null } | null;
  };
};

function mapInboxRows(data: InboxRaw[]): NotificationRow[] {
  return data.map(({ event, ...row }): NotificationRow => {
    const person = event.about?.kind === 'person' ? event.about : null;
    const group = event.about && !person ? event.about : null;
    return {
      id: row.id,
      kind: event.kind as NotificationRow['kind'],
      card_id: event.card_id,
      board_id: event.board_id,
      actor_id: event.actor?.account_id ?? null,
      subject_id: person?.account_id ?? null,
      subject_team_id: group?.id ?? null,
      href: event.detail?.href ?? null,
      invite_status: null,
      subject_team_name: group?.name ?? null,
      body: event.detail?.body ?? null,
      created_at: row.created_at,
      seen_at: row.seen_at,
      agent: event.agent ?? false,
      actor_name: event.actor?.name ?? null,
      actor_photo: event.actor?.account?.avatar_url || event.actor?.photo || null,
      subject_name: person?.name ?? null,
      card_number: event.cards?.number ?? null,
      card_title: event.cards?.title ?? null,
      board_name: event.boards?.name ?? null,
      channel_id: event.channel_id,
      channel_name: event.channels?.name ?? null,
    };
  });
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
    .eq('account_id', user.id)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  const rows = mapInboxRows((data ?? []) as unknown as InboxRaw[]);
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
    .eq('account_id', user.id)
    .or(
      `and(created_at.eq."${before.createdAt}",id.lt."${before.id}"),created_at.lt."${before.createdAt}"`,
    )
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  const rows = mapInboxRows((data ?? []) as unknown as InboxRaw[]);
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
    .eq('account_id', user.id)
    .is('seen_at', null);
}

/** Mark one row read (a click-through), or put it back under Unread. The
 *  person's own rows only, by RLS. */
export async function markNotificationSeen(id: string, seen = true): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  await supabase
    .from('notifications')
    .update({ seen_at: seen ? new Date().toISOString() : null })
    .eq('id', id);
}

/** Opening a card = seeing everything about it: auto-mark-read, except
 *  access requests, which wait for an answer. */
export async function markCardNotificationsSeen(cardId: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return;
  await supabase.rpc('mark_notifications_seen', { p_card_id: cardId });
}

/** Opening a board = seeing its board-level rows (access granted, access
 *  provided) — auto-mark-read. Card rows stay unread until the card itself is
 *  opened, and access requests until they are answered. */
export async function markBoardNotificationsSeen(boardId: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return;
  await supabase.rpc('mark_notifications_seen', { p_board_id: boardId });
}
