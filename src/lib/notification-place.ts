// Where a notification leads and what sort of row it is. Every page needs this
// for its count; the words (notification-text.ts) come with the list.
import type { NotificationRow } from './notifications';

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

/** What can wait: it stands in the list and makes no sound. Work that is
 *  finished, and what an agent writes on a card somebody follows. */
export function isQuietRow(row: Pick<NotificationRow, 'kind' | 'agent'>): boolean {
  return row.kind === 'finished' || (row.kind === 'chat' && Boolean(row.agent));
}

/** Meant for this person, and not only said where they listen: Home and a
 *  workspace's dot show these. Conversations show their own. */
export function isChatRow(row: Pick<NotificationRow, 'kind'>): boolean {
  return row.kind === 'chat' || row.kind === 'message';
}

/** Rows about a conversation: seeing it is reading them. */
export function isTalkRow(row: Pick<NotificationRow, 'kind'>): boolean {
  return ['mention', 'reply', 'comment', 'chat', 'message'].includes(row.kind);
}
