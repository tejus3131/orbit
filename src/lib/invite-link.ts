// The invite notification's accept link is also its identity handle:
// the DB writes href = '/invite/<token>' (notify_workspace_invite),
// and both the inbox snapshot (the live status read, card #140) and
// the panel's actions (accept, sibling locking) recover the token from
// the row's href. One owner, importable from lib and components alike.

import type { NotificationRow } from './notifications';

/** Pull the invite token out of the notification's accept href. */
export function inviteTokenOf(row: Pick<NotificationRow, 'href'>): string | null {
  const match = row.href?.match(/\/invite\/([0-9a-f-]{16,})/i);
  return match?.[1] ?? null;
}
