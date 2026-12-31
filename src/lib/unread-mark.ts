// Unread, where Orbit is only an icon: the browser tab gets the mark with a
// blue dot, and the installed app its count, where the system draws one.
import { art } from './brand';

export function showUnread(count: number): void {
  if (typeof document === 'undefined') return;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const href = art(count > 0 ? '/icons/tab-new.png' : '/favicon.ico');
  if (link && link.getAttribute('href') !== href) link.setAttribute('href', href);
  // Not everywhere, and refused without permission: the bell still counts.
  const change = count > 0 ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.();
  change?.catch(() => {});
}
