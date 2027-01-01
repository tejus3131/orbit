// How the inbox reads: several events on one thing are one item (journeys:
// Notifications, K2). Requests and invites each need their own answer, so
// they never fold.
import { actorOf, placeOf } from './notification-text';
import type { NotificationRow } from './notifications';

export type InboxFilter =
  'all' | 'waiting' | 'mentions' | 'messages' | 'assigned' | 'requests' | 'invites';

export const INBOX_FILTERS: { id: InboxFilter; label: string; kinds: NotificationRow['kind'][] }[] =
  [
    { id: 'all', label: 'Everything', kinds: [] },
    { id: 'waiting', label: 'Waiting for you', kinds: ['waiting'] },
    { id: 'mentions', label: 'Mentions', kinds: ['mention', 'reply'] },
    { id: 'messages', label: 'Messages', kinds: ['message', 'chat', 'comment'] },
    { id: 'assigned', label: 'Assigned', kinds: ['assignment'] },
    {
      id: 'requests',
      label: 'Requests',
      kinds: ['access_request', 'access_provided', 'access_denied', 'access_granted'],
    },
    { id: 'invites', label: 'Invites', kinds: ['invite'] },
  ];

export function matchesFilter(row: Pick<NotificationRow, 'kind'>, filter: InboxFilter): boolean {
  const kinds = INBOX_FILTERS.find((entry) => entry.id === filter)?.kinds ?? [];
  return kinds.length === 0 || kinds.includes(row.kind);
}

const FOLDS = new Set<NotificationRow['kind']>([
  'mention',
  'reply',
  'assignment',
  'comment',
  'chat',
  'message',
  'finished',
]);

export type InboxGroup = { key: string; rows: NotificationRow[] };

/** Newest-first rows in, newest-first groups out. */
export function groupRows(rows: NotificationRow[]): InboxGroup[] {
  const groups = new Map<string, InboxGroup>();
  for (const row of rows) {
    const thing = FOLDS.has(row.kind)
      ? (row.card_id ?? row.board_id ?? row.channel_id ?? null)
      : null;
    const key = thing ?? row.id;
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { key, rows: [row] });
  }
  return [...groups.values()];
}

/** "Asha and 1 more on #12" when several people touched one thing, else null. */
export function crowdLine(group: InboxGroup, meId: string | null): string | null {
  const names = [...new Set(group.rows.map((row) => actorOf(row, meId)))];
  if (names.length < 2) return null;
  const row = group.rows[0]!;
  const where = placeOf(row);
  return `${names[0]} and ${names.length - 1} more ${row.channel_id ? 'in' : 'on'} ${where}`;
}

/** The heading a day's items stand under. */
export function dayOf(iso: string, now = new Date()): 'Today' | 'Yesterday' | 'Earlier' {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const at = new Date(iso);
  if (at >= midnight) return 'Today';
  midnight.setDate(midnight.getDate() - 1);
  return at >= midnight ? 'Yesterday' : 'Earlier';
}

export function shortAge(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - +new Date(iso)) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 60 * 24 * 7) return `${Math.floor(minutes / (60 * 24))}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
