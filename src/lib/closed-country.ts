// The country this page was opened from, when Orbit is not open there. The
// server knows it (server/countries.ts) and writes it on the document, so the
// page and its server render agree. It never changes while the page lives.
import { getRequestEvent, isServer } from '@solidjs/web';

/** On an answer that was refused because of the country. */
export const CLOSED_HEADER = 'X-Orbit-Closed';

export function closedCountry(): string | null {
  if (isServer) return (getRequestEvent()?.locals.closedCountry as string | undefined) ?? null;
  return document.documentElement.dataset.closed ?? null;
}
