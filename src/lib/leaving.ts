// A page of ours was asked for and is not here yet. The router can say so too
// (`useIsRouting`), but that part of it weighs 7 KiB on every page.

/** Longer than any page takes: a press that led nowhere is forgotten. */
const GIVE_UP_MS = 15_000;

/** Whether a press leads to another page of this app, in this tab. */
export function leadsAway(event: MouseEvent, here: string): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return false;
  }
  const link = event.target instanceof Element ? event.target.closest('a') : null;
  if (!link?.href || link.target || link.hasAttribute('download')) return false;
  const to = new URL(link.href);
  const from = new URL(here);
  return to.origin === from.origin && to.pathname + to.search !== from.pathname + from.search;
}

/** Tells when such a press happens, and when it is over. The router writes the
 *  address when the new page is on screen. Returns the way out. */
export function watchLeaving(tell: (leaving: boolean) => void): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const press = (event: MouseEvent) => {
    const from = window.location.href;
    if (!navigator.onLine || !leadsAway(event, from)) return;
    const until = Date.now() + GIVE_UP_MS;
    tell(true);
    clearInterval(timer);
    timer = setInterval(() => {
      if (window.location.href === from && Date.now() < until) return;
      clearInterval(timer);
      tell(false);
    }, 50);
  };
  document.addEventListener('click', press, { capture: true });
  return () => {
    document.removeEventListener('click', press, { capture: true });
    clearInterval(timer);
  };
}
