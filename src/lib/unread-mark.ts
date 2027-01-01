// Unread, where Orbit is only an icon: the browser tab gets the mark with a
// blue dot, and the installed app its count, where the system draws one.
import { art } from './brand';
import type { NotificationRow } from './notifications';

export function showUnread(count: number): void {
  if (typeof document === 'undefined') return;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const href = art(count > 0 ? '/icons/tab-new.png' : '/favicon.ico');
  if (link && link.getAttribute('href') !== href) link.setAttribute('href', href);
  // Not everywhere, and refused without permission: the bell still counts.
  const change = count > 0 ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.();
  change?.catch(() => {});
}

/** What was read here leaves the lock screen and the system's list as well. */
export async function clearShown(
  unread: readonly Pick<NotificationRow, 'channel_id' | 'card_id' | 'board_id'>[],
): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  const waits = new Set(unread.map((row) => row.channel_id ?? row.card_id ?? row.board_id));
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    for (const shown of (await registration?.getNotifications?.()) ?? []) {
      // Only what stands for a talk, a card or a board; a fresh one may be
      // here before its row is.
      if (!/^[0-9a-f-]{36}$/.test(shown.tag) || waits.has(shown.tag)) continue;
      if (Date.now() - ((shown as { timestamp?: number }).timestamp ?? 0) > 10_000) shown.close();
    }
  } catch {
    // They stay until they are pressed.
  }
}
