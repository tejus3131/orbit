// Shared vocabulary for rendering a notification row everywhere it shows
// up — toasts, the bell panel. One place decides what each kind says and
// where it clicks through to.
import type { NotificationRow } from './notifications';
import { excerptOf } from './quote';

/** Split the mentions in markdown text (`[Name](team:<uuid>)` links) into
 *  people, as account ids, and group teams — the client-side twin of the
 *  server's parser. A mention of a person names their team. */
export function splitMentions(
  source: string,
  members: { user_id: string; person_id: string }[],
): { userIds: string[]; teamIds: string[] } {
  const accounts = new Map(members.map((member) => [member.person_id, member.user_id]));
  const userIds: string[] = [];
  const teamIds: string[] = [];
  for (const match of source.matchAll(/\]\(team:([0-9a-f-]{36})\)/g)) {
    const account = accounts.get(match[1]);
    if (account) userIds.push(account);
    else teamIds.push(match[1]);
  }
  return { userIds, teamIds };
}

/** Who did it, as the reader knows them: you, someone else, or an agent that
 *  acts under a person's name. The same words wherever a name is shown. A person
 *  who clicked in a panel of their AI app did it `via` that connection. */
export function whoDid(
  name: string,
  mine: boolean,
  agent: boolean | undefined,
  via?: string | null,
): string {
  if (!agent) return (mine ? 'You' : name) + (via ? `, in ${via}` : '');
  return mine ? 'Your agent' : `${name}’s agent`;
}

/** For a notification: you are never told of your own doing, so your own name
 *  stays a name. */
export function actorOf(
  row: Pick<NotificationRow, 'actor_id' | 'actor_name' | 'agent'>,
  meId: string | null,
): string {
  const name = row.actor_name ?? 'Someone';
  return row.agent ? whoDid(name, !!meId && row.actor_id === meId, true) : name;
}

/** finish_card writes "Done: …", "Blocked: …" or "Gave up: …". */
const finishedOrStopped = (body: string | null | undefined): string =>
  !body || body.startsWith('Done: ') ? 'finished' : 'stopped work on';

/** One line of prose for the row, plus its supporting detail. */
export function notificationLine(
  row: NotificationRow,
  meId: string | null,
): { text: string; detail: string } {
  const actor = actorOf(row, meId);
  const subject = row.subject_name ?? 'someone';
  const team = row.subject_team_name ?? row.subject_team_id ?? 'a team';
  const board = row.board_name ?? 'a board';
  const where = row.card_number !== null ? `#${row.card_number}` : board;
  switch (row.kind) {
    case 'mention':
      return {
        text: `${actor} mentioned you on ${where}`,
        detail: [row.card_title, board].filter(Boolean).join(' · '),
      };
    case 'reply':
      return {
        text: `${actor} replied to you ${row.card_number !== null ? 'on' : 'in'} ${where}`,
        detail: excerptOf(row.body ?? '') || (row.card_title ?? ''),
      };
    case 'assignment':
      return {
        text: `${actor} assigned you to ${where}`,
        detail: [row.card_title, board].filter(Boolean).join(' · '),
      };
    case 'comment':
      return {
        text: `${actor} commented on ${where}`,
        detail: [row.card_title, board].filter(Boolean).join(' · '),
      };
    case 'finished':
      return {
        text: `${actor} ${finishedOrStopped(row.body)} ${where}`,
        detail: row.body ?? row.card_title ?? board,
      };
    case 'waiting':
      return {
        text: `${actor} needs you on ${where}`,
        detail: row.body ?? row.card_title ?? board,
      };
    case 'access_request':
      return {
        text: row.subject_team_id
          ? `${actor} asked you to give @${team} access to ${board}`
          : `${actor} asked you to give ${subject} access to ${board}`,
        detail: row.card_title ?? 'Grant or deny from here',
      };
    case 'access_provided':
      return {
        text:
          row.actor_id && row.actor_id === meId
            ? row.subject_team_id
              ? `You gave @${team} access to ${board}`
              : `You gave ${subject} access to ${board}`
            : row.subject_team_id
              ? `${actor} granted @${team} access to ${board}`
              : `${actor} granted ${subject} access to ${board}`,
        detail: row.card_number !== null ? `They can now see ${where}` : (row.card_title ?? ''),
      };
    case 'access_denied':
      return {
        text: row.subject_team_id
          ? `${actor} denied @${team}'s request for ${board}`
          : `${actor} denied ${subject}'s request for ${board}`,
        detail: '',
      };
    case 'access_granted':
      return {
        text: `${actor} gave you access to ${board}`,
        detail: '',
      };
    case 'access_revoked':
      return {
        text: `${actor} removed your access to ${board}`,
        detail: '',
      };
    case 'role_changed':
      return {
        text: `${actor} made you ${row.body ?? 'a member'}`,
        detail: 'Workspace role updated',
      };
    case 'chat':
      return {
        text:
          row.card_number !== null
            ? `${actor} commented on ${where}`
            : `${actor} messaged ${board}`,
        detail: row.body ?? row.card_title ?? '',
      };
    case 'team_added':
      return {
        text: `${actor} added you to @${team}`,
        detail: '',
      };
    case 'team_removed':
      return {
        text: `${actor} removed you from @${team}`,
        detail: '',
      };
    case 'workspace_purged':
      // 0071's bulk purge: the body carries the counts.
      return {
        text: `${actor} purged every board in this workspace`,
        detail: row.body ?? '',
      };
    case 'invite':
      return {
        text: `${actor} invited you to ${row.body ?? 'a workspace'}`,
        detail: 'Tap to accept',
      };
  }
  // A kind this build doesn't know yet: degrade to the stored body
  // instead of throwing — the bell must never crash on a new row.
  return {
    text: row.body ?? 'Notification',
    detail: '',
  };
}

/** Notification hrefs are stored as absolute URLs (they also ride email
 *  + OS notifications). The router wants a PATH — this normalizes. */
export function hrefToPath(href: string): string {
  if (/^https?:\/\//i.test(href)) {
    try {
      return new URL(href).pathname + new URL(href).search;
    } catch {
      return '/home';
    }
  }
  return href.startsWith('/') ? href : `/${href}`;
}

/** Where clicking the row (toast, panel) goes. */
export function notificationHref(row: NotificationRow): string {
  if (row.href) return row.href;
  switch (row.kind) {
    case 'access_request':
      return row.board_id ? `/b/${row.board_id}` : '/home';
    case 'access_denied':
    case 'team_added':
    case 'team_removed':
    case 'role_changed':
    case 'access_revoked':
      return '/home';
    default:
      if (row.card_id) {
        // Comments and mentions open on the conversation.
        const tab = ['comment', 'mention', 'reply', 'chat'].includes(row.kind)
          ? '&tab=comments'
          : '';
        return `/b/${row.board_id}?card=${row.card_id}${tab}`;
      }
      // Board-scope rows (chat + its mentions) land with the chat open.
      if (row.board_id) return `/b/${row.board_id}?chat=1`;
      return '/home';
  }
}

/** The quiet rows: chat activity lives in the bell panel's hidden section
 *  (no sound, no toast, not in the unread badge). */
export function isChatRow(row: Pick<NotificationRow, 'kind'>): boolean {
  return row.kind === 'chat';
}

/** Rows about a conversation: seeing it is reading them. */
export function isTalkRow(row: Pick<NotificationRow, 'kind'>): boolean {
  return ['mention', 'reply', 'comment', 'chat'].includes(row.kind);
}
