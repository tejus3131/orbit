// Offline, a board this device never saved does not open (#255): the
// click is answered where the user already is. A saved board opens as
// always. Reaching an unsaved board by URL still lands on the board
// route's own offline page.
import { cacheGet } from './cache';
import { boardIn } from './nav/panel';
import { connectivity } from './offline-state';

/**
 * Check clicks on board links while offline. It listens in the capture
 * phase so it runs before the router, which leaves a click alone once
 * `preventDefault` has been called.
 */
export function installOfflineBoardGuard(
  open: (href: string) => void,
  refuse: () => void,
): () => void {
  const onClick = (event: MouseEvent) => {
    if (connectivity() !== 'offline') return;
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element | null)?.closest?.('a[href]');
    if (!(anchor instanceof HTMLAnchorElement) || anchor.target) return;
    const url = new URL(anchor.href);
    if (url.origin !== location.origin) return;
    const boardId = boardIn(url.pathname);
    if (!boardId) return;
    event.preventDefault();
    void cacheGet(`board:${boardId}`).then((saved) => {
      if (saved === null) refuse();
      else open(url.pathname + url.search + url.hash);
    });
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}
