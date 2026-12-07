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

import { createSupabaseRequestClient } from './supabase';
import { pushToUsers, type PushPayload } from './push';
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
 * Which of these users CANNOT see the board — not a member of its
 * workspace, or a member without a per-board override, the creator
 * pointer, an owner/admin role or a team grant (mirrors the
 * user_board_access() rules, ADR-0024: membership is the precondition).
 * A mention that lands on them must not notify; the author gets the
 * blocked list back instead.
 */
export async function filterInaccessible(
  supabase: Client,
  boardId: string,
  userIds: string[],
): Promise<string[]> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (ids.length === 0) return [];
  const { data: board } = await supabase
    .from('boards')
    .select('owner_id, workspace_id')
    .eq('id', boardId)
    .maybeSingle();
  if (!board?.workspace_id) return ids; // invisible/odd board — treat as blocked
  const { data: members } = await supabase
    .from('workspace_members')
    .select('user_id, role')
    .eq('workspace_id', board.workspace_id)
    .in('user_id', ids);
  const roles = new Map((members ?? []).map((row) => [row.user_id as string, row.role as string]));
  const { data: overrides } = await supabase
    .from('board_access')
    .select('user_id')
    .eq('board_id', boardId)
    .in('user_id', ids);
  const granted = new Set((overrides ?? []).map((row) => row.user_id as string));
  // Team grants: membership in a team with access to this board counts.
  const { data: teamGrants } = await supabase
    .from('board_team_access')
    .select('team_id')
    .eq('board_id', boardId);
  const grantedTeams = new Set((teamGrants ?? []).map((row) => row.team_id as string));
  if (grantedTeams.size > 0) {
    const { data: teamRows } = await supabase
      .from('team_members')
      .select('team_id, user_id')
      .in('user_id', ids);
    for (const row of (teamRows ?? []) as { team_id: string; user_id: string }[]) {
      if (grantedTeams.has(row.team_id)) granted.add(row.user_id);
    }
  }
  return ids.filter((id) => {
    // Membership first (ADR-0024): a non-member of the board's
    // workspace is blocked whatever the override or pointer rows say.
    if (!roles.has(id)) return true;
    if (granted.has(id)) return false;
    if (board.owner_id === id) return false;
    const role = roles.get(id);
    return role !== 'owner' && role !== 'admin';
  });
}

// ── notification rows + their push payloads ────────────────────────────────

export type NotifyKind =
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
  const url = boardId ? (cardId ? `/b/${boardId}?card=${cardId}` : `/b/${boardId}?chat=1`) : '/';
  const teamId = row.subjectTeamId ?? null;
  const [board, card, actor, subject, team] = await Promise.all([
    boardId
      ? supabase.from('boards').select('name').eq('id', boardId).maybeSingle()
      : Promise.resolve({ data: null }),
    cardId
      ? supabase.from('cards').select('number, title').eq('id', cardId).maybeSingle()
      : Promise.resolve({ data: null }),
    actorId
      ? supabase.from('profiles').select('display_name').eq('id', actorId).maybeSingle()
      : Promise.resolve({ data: null }),
    subjectId
      ? supabase.from('profiles').select('display_name').eq('id', subjectId).maybeSingle()
      : Promise.resolve({ data: null }),
    teamId
      ? supabase.from('teams').select('name').eq('id', teamId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const cardRow = card.data as { number: number | null; title: string | null } | null;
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
    actorName: (actor.data as { display_name: string | null } | null)?.display_name ?? 'Someone',
    subjectName:
      (subject.data as { display_name: string | null } | null)?.display_name ?? 'someone',
    teamName: (team.data as { name: string | null } | null)?.name ?? 'a team',
  };
}

/** The OS-level notification text for a row addressed to `recipient`. */
function payloadFor(row: NewNotification, ctx: Ctx, recipient: string): PushPayload {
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
        url: row.boardId ? `/b/${row.boardId}` : '/',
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
        url: '/',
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
        url: '/',
        tag: row.boardId ?? row.kind,
      };
    case 'role_changed':
      return {
        title: `${ctx.actorName} made you ${row.body ?? 'a member'}`,
        body: '',
        url: '/',
        tag: 'role',
      };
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
        url: '/',
        tag: row.subjectTeamId ?? 'team',
      };
    case 'team_removed':
      return {
        title: `${ctx.actorName} removed you from @${ctx.teamName}`,
        body: '',
        url: '/',
        tag: row.subjectTeamId ?? 'team',
      };
    case 'workspace_purged':
      // 0071: the row is SQL-inserted by purge_workspace_boards, so it
      // never rides this path today — the shape keeps the unions honest.
      return {
        title: `${ctx.actorName} purged every board in this workspace`,
        body: row.body ?? '',
        url: '/',
        tag: 'workspace_purged',
      };
    case 'invite':
      return {
        title: `${ctx.actorName} invited you to ${row.body ?? 'a workspace'}`,
        body: 'Tap to accept',
        url: row.href ?? '/',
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
  try {
    const supabase = createSupabaseRequestClient();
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
