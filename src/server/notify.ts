// Server-only: web-push notification rows. Called from inside the
// access/teams/workspaces flows — failures never break the write
// that caused them. Every row insert happens in the database (the
// per-op SQL functions and the guarded notify functions, 0111);
// this file only delivers the OS-level push for rows the write path
// already reports (best effort, prunes dead endpoints).
//
// Chat/comment mention parsing, access checks and the notification
// fan-out live in the per-op SQL functions now (card #131, migration
// 0104): the server fns get {message, delivered_mentions,
// withheld_mentions} back and only push the loud rows here.
import 'server-only';

import { createSupabaseRequestClient, createSupabaseServiceClient } from './supabase';
import { keysReady, pushToUsers, type PushPayload } from './push';
import { whoDid } from '../lib/notification-text';
import { excerptOf } from '../lib/excerpt';
import { logError } from '../lib/logger';

/** Mention targets an op could not notify (they cannot see the board) —
 *  the shared {message, delivered, withheld} shape both write paths
 *  return (web wrapper and MCP tool result alike, 0104). */
export type WithheldMentions = {
  users: { id: string; name: string }[];
  teams: { id: string; name: string }[];
};

type Client = ReturnType<typeof createSupabaseRequestClient>;

/**
 * Which of these users CANNOT see the board, by the database's one access
 * rule. A mention that lands on them must not notify; the author gets the
 * blocked list back instead.
 */
export async function filterInaccessible(
  supabase: Client,
  boardId: string,
  userIds: string[],
): Promise<string[]> {
  const ids = [...new Set(userIds)].filter(Boolean);
  const verdicts = await Promise.all(
    ids.map(async (id) => {
      const { data } = await supabase.rpc('user_board_access_for', {
        p_board_id: boardId,
        p_user_id: id,
      });
      return data ? null : id;
    }),
  );
  return verdicts.filter((id) => id !== null);
}

// ── notification rows + their push payloads ────────────────────────────────

export type NotifyKind =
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
  | 'team_added'
  | 'team_removed'
  | 'workspace_purged'
  | 'invite'
  | 'waiting'
  /** Something new in a direct message or a channel; the bell has no such row. */
  | 'message';

export type NewNotification = {
  userId: string;
  kind: NotifyKind;
  cardId?: string | null;
  boardId?: string | null;
  actorId?: string | null;
  /** Who the row is ABOUT (the person an access request concerns). */
  subjectId?: string | null;
  /** The TEAM a row is about (team access requests, team membership). */
  subjectTeamId?: string | null;
  /** A direct click target (invites carry their accept URL). */
  href?: string | null;
  body?: string | null;
  /** The channel it is about, by name; empty for a direct message. */
  where?: string | null;
  /** Done by the actor's agent, not by their own hand. */
  agent?: boolean;
};

type Ctx = {
  boardId: string | null;
  cardId: string | null;
  url: string;
  cardLabel: string;
  cardTitle: string;
  boardName: string;
  actorName: string;
  subjectName: string;
  teamName: string;
};

async function contextFor(supabase: Client, row: NewNotification): Promise<Ctx> {
  const boardId = row.boardId ?? null;
  const cardId = row.cardId ?? null;
  const actorId = row.actorId ?? null;
  const subjectId = row.subjectId ?? null;
  // Board-scope rows (chat + its mentions) land with the chat panel open.
  const url = row.href
    ? row.href
    : boardId
      ? cardId
        ? `/b/${boardId}?card=${cardId}${
            ['comment', 'mention', 'reply', 'chat'].includes(row.kind) ? '&tab=comments' : ''
          }`
        : `/b/${boardId}?chat=1`
      : '/home';
  const teamId = row.subjectTeamId ?? null;
  const [board, card, actor, subject, team] = await Promise.all([
    boardId
      ? supabase.from('boards').select('name').eq('id', boardId).maybeSingle()
      : Promise.resolve({ data: null }),
    cardId
      ? supabase.from('cards').select('number, title').eq('id', cardId).maybeSingle()
      : Promise.resolve({ data: null }),
    actorId
      ? supabase.from('accounts').select('display_name').eq('id', actorId).maybeSingle()
      : Promise.resolve({ data: null }),
    subjectId
      ? supabase.from('accounts').select('display_name').eq('id', subjectId).maybeSingle()
      : Promise.resolve({ data: null }),
    teamId
      ? supabase.from('teams').select('name').eq('id', teamId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const cardRow = card.data as { number: number | null; title: string | null } | null;
  const actorName =
    (actor.data as { display_name: string | null } | null)?.display_name ?? 'Someone';
  const boardName = (board.data as { name: string | null } | null)?.name ?? 'a board';
  const cardLabel =
    cardRow?.number !== null && cardRow?.number !== undefined ? `#${cardRow.number}` : boardName;
  return {
    boardId: boardId,
    cardId: cardId,
    url,
    cardLabel,
    cardTitle: cardRow?.title ?? '',
    boardName,
    actorName: row.agent ? whoDid(actorName, actorId === row.userId, true) : actorName,
    subjectName:
      (subject.data as { display_name: string | null } | null)?.display_name ?? 'someone',
    teamName: (team.data as { name: string | null } | null)?.name ?? 'a team',
  };
}

/** The OS-level notification text for a row addressed to `recipient`. */
function payloadFor(row: NewNotification, ctx: Ctx, recipient: string): PushPayload {
  if (typeof row.where === 'string') {
    const place = row.where ? `#${row.where}` : null;
    const did = row.kind === 'reply' ? 'replied to you' : 'mentioned you';
    return {
      title:
        row.kind === 'message'
          ? [ctx.actorName, place].filter(Boolean).join(' in ')
          : `${ctx.actorName} ${did} in ${place ?? 'a direct message'}`,
      body: excerptOf(row.body ?? ''),
      url: ctx.url,
      // One line for each conversation: a new message takes the last one's place.
      tag: ctx.url.split('?')[0]!,
    };
  }
  const where = ctx.cardLabel;
  const fallbackBody = row.body ?? ctx.cardTitle;
  switch (row.kind) {
    case 'mention':
      return {
        title: `${ctx.actorName} mentioned you on ${where}`,
        body: fallbackBody,
        url: ctx.url,
        tag: row.cardId ?? row.boardId ?? row.kind,
      };
    case 'reply':
      return {
        title: `${ctx.actorName} replied to you ${row.cardId ? 'on' : 'in'} ${where}`,
        body: excerptOf(fallbackBody),
        url: ctx.url,
        tag: row.cardId ?? row.boardId ?? row.kind,
      };
    case 'assignment':
      return {
        title: `${ctx.actorName} assigned you to ${where}`,
        body: ctx.cardTitle,
        url: ctx.url,
        tag: row.cardId ?? row.boardId ?? row.kind,
      };
    case 'comment':
      return {
        title: `${ctx.actorName} commented on ${where}`,
        body: fallbackBody,
        url: ctx.url,
        tag: row.cardId ?? row.boardId ?? row.kind,
      };
    case 'access_request':
      return {
        title: `${ctx.actorName} asked you to grant ${ctx.subjectName} access to ${ctx.boardName}`,
        body: fallbackBody,
        url: row.boardId ? `/b/${row.boardId}` : '/home',
        tag: `${row.boardId}:${row.subjectId}:${row.subjectTeamId ?? ''}`,
      };
    case 'access_provided':
      return {
        title:
          recipient === row.actorId
            ? `You gave ${ctx.subjectName} access to ${ctx.boardName}`
            : `${ctx.actorName} granted ${ctx.subjectName} access to ${ctx.boardName}`,
        body: row.cardId ? `They can now see ${where}` : '',
        url: ctx.url,
        tag: `${row.boardId}:${row.subjectId}:provided`,
      };
    case 'access_denied':
      return {
        title: `${ctx.actorName} denied ${ctx.subjectName}'s access request`,
        body: `for ${ctx.boardName}`,
        url: '/home',
        tag: `${row.boardId}:${row.subjectId}:${row.subjectTeamId ?? ''}:denied`,
      };
    case 'access_granted':
      return {
        title: `${ctx.actorName} gave you access to ${ctx.boardName}`,
        body: '',
        url: ctx.url,
        tag: row.boardId ?? row.kind,
      };
    case 'access_revoked':
      return {
        title: `${ctx.actorName} removed your access to ${ctx.boardName}`,
        body: '',
        url: '/home',
        tag: row.boardId ?? row.kind,
      };
    case 'role_changed':
      return {
        title: `${ctx.actorName} made you ${row.body ?? 'a member'}`,
        body: '',
        url: '/home',
        tag: 'role',
      };
    case 'message':
    case 'chat':
      // Quiet activity — never pushed, shown in the inbox's chat section.
      return {
        title: `${ctx.actorName} on ${ctx.boardName}`,
        body: fallbackBody,
        url: ctx.url,
        tag: row.boardId ?? row.cardId ?? 'chat',
      };
    case 'team_added':
      return {
        title: `${ctx.actorName} added you to @${ctx.teamName}`,
        body: '',
        url: '/home',
        tag: row.subjectTeamId ?? 'team',
      };
    case 'team_removed':
      return {
        title: `${ctx.actorName} removed you from @${ctx.teamName}`,
        body: '',
        url: '/home',
        tag: row.subjectTeamId ?? 'team',
      };
    case 'workspace_purged':
      // 0071: the row is SQL-inserted by purge_workspace_boards, so it
      // never rides this path today — the shape keeps the unions honest.
      return {
        title: `${ctx.actorName} purged every board in this workspace`,
        body: row.body ?? '',
        url: '/home',
        tag: 'workspace_purged',
      };
    case 'waiting':
      return {
        title: `${ctx.actorName} needs you on ${where}`,
        body: fallbackBody,
        url: ctx.url,
        tag: row.cardId ?? row.kind,
      };
    case 'invite':
      return {
        title: `${ctx.actorName} invited you to ${row.body ?? 'a workspace'}`,
        body: 'Tap to accept',
        url: row.href ?? '/home',
        tag: 'invite',
      };
  }
}

/**
 * Web-push notification rows the DATABASE already inserted (the per-op
 * functions, card #129): the SQL op returns the loud rows it created,
 * and this fan-out delivers the OS-level push the app always sent.
 * The rows already exist — nothing is inserted here, and 'chat' rows
 * never push (they are the inbox's quiet section). Best effort by
 * contract: logged, never thrown.
 */
export async function pushNotifications(rows: NewNotification[]): Promise<void> {
  if (rows.length === 0) return;
  await push(rows, createSupabaseRequestClient);
}

/** The same for what agents did (0162). Their writes happen in the MCP
 *  function, so the app takes the notices once a call has passed through it. */
export async function pushAgentNotices(): Promise<void> {
  if (!keysReady()) return;
  try {
    const supabase = createSupabaseServiceClient();
    const { data, error } = await supabase.rpc('take_agent_pushes');
    if (error) throw error;
    const rows = (data ?? []) as {
      user_id: string;
      kind: NotifyKind;
      card_id: string | null;
      board_id: string | null;
      actor_id: string | null;
      subject_id: string | null;
      subject_team_id: string | null;
      href: string | null;
      body: string | null;
    }[];
    await push(
      rows.map((row) => ({
        userId: row.user_id,
        kind: row.kind,
        cardId: row.card_id,
        boardId: row.board_id,
        actorId: row.actor_id,
        subjectId: row.subject_id,
        subjectTeamId: row.subject_team_id,
        href: row.href,
        body: row.body,
        agent: true,
      })),
      () => supabase,
    );
  } catch (error) {
    logError('pushAgentNotices', 'push_failed', error);
  }
}

async function push(rows: NewNotification[], client: () => Client): Promise<void> {
  try {
    const supabase = client();
    await Promise.allSettled(
      rows
        .filter((row) => row.kind !== 'chat' && row.userId)
        .map(async (row) => {
          const ctx = await contextFor(supabase, row);
          await pushToUsers([row.userId], payloadFor(row, ctx, row.userId));
        }),
    );
  } catch (error) {
    logError('pushNotifications', 'push_failed', error);
  }
}

// ── Slack-style chat notification levels ───────────────────────────────────
// Per user, per scope (a board's chat or a card's comments):
//   all            — every message (as a quiet 'chat' row) + mentions
//   mentions_team  — direct + team mentions (loud)
//   direct         — direct mentions only
//   none           — nothing at all
// The level resolution itself moved into the per-op SQL functions
// (card #131, migration 0104): notify_chat_mentions resolves each
// person's level through the audience-scoped helper
// (chat_audience_level, migration 0110) and inserts the loud 'mention'
// and quiet 'chat' rows in the write's own transaction.
