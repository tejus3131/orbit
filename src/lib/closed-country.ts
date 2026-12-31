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

/** Named with an article in a sentence: "in the Netherlands". */
const WITH_THE = 'AE BS CD CF CG DO FK GB GM KM KY MH MV NL PH SB SC TC US VG VI'.split(' ');

/** "Germany" for DE, "the Netherlands" for NL; null for a code that names no country. */
export function countryName(code: string | null | undefined): string | null {
  if (!code || !/^[A-Z]{2}$/.test(code) || code === 'XX') return null;
  const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code);
  if (!name || name === code) return null;
  return WITH_THE.includes(code) ? `the ${name}` : name;
}
