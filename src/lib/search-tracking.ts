// What a search was like, for the dashboards: which filters it used, whether it
// had words and how many cards it found. Never the words or what was picked.
import { parseSearch } from './search-syntax';
import { track } from './telemetry';

/** A search counts once its answer has been on screen this long, so typing one
 *  is one search and not ten. */
const LOOKED_MS = 2_000;

export function trackSearch(
  query: string,
  results: number,
  offline: boolean,
  startedAt: number,
): ReturnType<typeof setTimeout> | undefined {
  if (!query.trim()) return undefined;
  const ms = Math.max(0, Date.now() - startedAt);
  return setTimeout(() => {
    const { text, is, ...lists } = parseSearch(query);
    const used = Object.entries(lists).flatMap(([key, values]) => (values.length > 0 ? [key] : []));
    if (is !== 'open') used.push('is');
    track('search_done', {
      filters: used.join(','),
      has_words: Boolean(text),
      results,
      offline,
      ms,
    });
  }, LOOKED_MS);
}
