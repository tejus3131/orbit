// Shared vocabulary for rendering a notification row everywhere it shows
// up — toasts, the bell panel. One place decides what each kind says and
// where it clicks through to.
import type { NotificationRow } from './notifications';
import { excerptOf } from './excerpt';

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

/** Where it happened: `#12`, `#general`, the board, or a direct message. */
export function placeOf(
  row: Pick<NotificationRow, 'card_number' | 'board_name' | 'channel_id' | 'channel_name'>,
): string {
  if (row.channel_id) return row.channel_name ? `#${row.channel_name}` : 'a direct message';
  return row.card_number !== null ? `#${row.card_number}` : (row.board_name ?? 'a board');
}

/** The thing it happened on, when the line does not say it in full. */
export function aboutOf(row: Pick<NotificationRow, 'card_title' | 'board_name'>): string {
  return row.card_title ? [row.card_title, row.board_name].filter(Boolean).join(' · ') : '';
}

/** One line of prose for the row, plus its supporting detail: what was said,
 *  where something was said. */
export function notificationLine(
  row: NotificationRow,
  meId: string | null,
): { text: string; detail: string } {
  const actor = actorOf(row, meId);
  const subject = row.subject_name ?? 'someone';
  const team = row.subject_team_name ?? row.subject_team_id ?? 'a team';
  const board = row.board_name ?? 'a board';
  const where = placeOf(row);
  if (row.channel_id) {
    const did = row.kind === 'reply' ? 'replied to you in' : 'mentioned you in';
    return {
      text:
        row.kind !== 'message'
          ? `${actor} ${did} ${where}`
          : row.channel_name
            ? `${actor} in ${where}`
            : `${actor} sent you a message`,
      detail: excerptOf(row.body ?? ''),
    };
  }
  switch (row.kind) {
    case 'mention':
      return {
        text: `${actor} mentioned you ${row.card_number !== null ? 'on' : 'in'} ${where}`,
        detail: excerptOf(row.body ?? '') || (row.card_title ?? ''),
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
        detail: excerptOf(row.body ?? '') || (row.card_title ?? ''),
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
        text: row.card_number !== null ? `${actor} commented on ${where}` : `${actor} in ${board}`,
        detail: excerptOf(row.body ?? '') || (row.card_title ?? ''),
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
        detail: '',
      };
  }
  // A kind this build doesn't know yet: degrade to the stored body
  // instead of throwing — the bell must never crash on a new row.
  return {
    text: row.body ?? 'Notification',
    detail: '',
  };
}
