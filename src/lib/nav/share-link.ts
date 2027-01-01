// The Share button and its palette command: copy `origin/s/<code>` for the
// page and panel in view (ADR-0036).
import { track } from '../telemetry';
import { showToast } from '../toasts';
import { messageHref, type MessagePlace } from './message-place';
import { sharePath } from './share';

/** Whether this address can be shared (the button hides when it cannot). */
export const canShare = (pathname: string, search: string): boolean =>
  sharePath(pathname + search) !== null;

export async function copyShareLink(
  pathname: string,
  search: string,
  of: 'page' | 'message' = 'page',
): Promise<void> {
  const path = sharePath(pathname + search);
  if (!path) return;
  track('link_copied', { of });
  const link = `${window.location.origin}${path}`;
  try {
    await navigator.clipboard.writeText(link);
    showToast({ message: 'Link copied. Whoever opens it signs in first, then lands here.' });
  } catch {
    // Blocked clipboard: show the link so it can still be copied by hand.
    showToast({ message: link, tone: 'plain' });
  }
}

/** The link of one message or comment: it opens the conversation there. */
export const copyMessageLink = (id: string, place: Omit<MessagePlace, 'seq'>): Promise<void> =>
  copyShareLink(messageHref(id, place), '', 'message');
