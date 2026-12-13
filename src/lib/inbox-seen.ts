// The instant half of "mark read": marking is applied to an in-memory set
// the moment it's clicked, and the server write follows under it. The
// live inbox confirms a beat later; the overlay just becomes redundant.
// (Same pattern as lib/seen.ts — the version signal re-runs every read.)
import { createSignal } from 'solid-js';

import { markNotificationSeen, type NotificationRow } from './notifications';

const [version, setVersion] = createSignal(0, { equals: false });
const seenIds = new Set<string>();
/** Marked unread again: id → the read time it had, so a later read elsewhere wins. */
const unseen = new Map<string, string | null>();

/** Mark rows optimistically seen (ids are safe to repeat). */
export function markSeenOptimistic(...ids: (string | null | undefined)[]): void {
  let changed = false;
  for (const id of ids) {
    if (id && (!seenIds.has(id) || unseen.has(id))) {
      seenIds.add(id);
      unseen.delete(id);
      changed = true;
    }
  }
  if (changed) setVersion(version() + 1);
}

export function markUnseenOptimistic(...rows: Pick<NotificationRow, 'id' | 'seen_at'>[]): void {
  for (const row of rows) {
    seenIds.delete(row.id);
    unseen.set(row.id, row.seen_at);
  }
  setVersion(version() + 1);
}

/** Read one item: at once here, and on the server behind it. */
export function readNotification(id: string): void {
  markSeenOptimistic(id);
  void markNotificationSeen(id).catch(() => {});
}

/** A row's effective read state: server value OR the optimistic overlay. */
export function isRowSeen(row: Pick<NotificationRow, 'id' | 'seen_at'>): boolean {
  version(); // track: optimistic marks re-run this
  if (unseen.has(row.id) && (row.seen_at === null || row.seen_at === unseen.get(row.id)))
    return false;
  return Boolean(row.seen_at) || seenIds.has(row.id);
}
