/**
 * Card-search query parsing (card #237) — the one place that decides how
 * a search box query becomes a PostgREST filter, so the web page and its
 * docs stay in step. A bare integer or `#<integer>` is a card-number
 * lookup: exact number matches rank first (a number is unique per
 * workspace, but the same number exists in every workspace the caller
 * can see), then the usual title/description text matches — a title can
 * contain the digits. Kept in step with the MCP `search` op
 * (0096_search_card_number.sql).
 */

/** `cards.number` is an int4 column; a wider value can never equal it
 *  (and PostgREST would reject the filter), so it searches as text. */
const MAX_CARD_NUMBER = 2147483647;

/** What a search query looks for: the card number it names (null when
 *  the query is plain text) and the PostgREST `.or()` filter that
 *  matches it. `filter` is null for an empty query. */
export type CardQuery = {
  number: number | null;
  filter: string | null;
};

/** The number a query names: `234` and `#234` both mean card 234.
 *  Anything else — blank, non-digits, a lone `#`, digits with other
 *  text, a value past the int4 column — is a text query and returns
 *  null. */
export function parseCardNumberQuery(query: string | undefined): number | null {
  const digits = query?.trim().replace(/^#/, '') ?? '';
  if (!/^\d+$/.test(digits)) return null;
  const number = Number(digits);
  // Number('') is 0, but the regex above already refuses '' — the guard
  // that matters here is the int4 bound.
  return Number.isSafeInteger(number) && number <= MAX_CARD_NUMBER ? number : null;
}

/** The full `.or()` filter for a search query, or null when there is
 *  nothing to search for. A number query matches the card number OR a
 *  title/description substring of the digits; a text query is the
 *  title/description substring match on the raw text. */
export function parseCardQuery(query: string | undefined): CardQuery {
  const text = query?.trim() ?? '';
  const number = parseCardNumberQuery(text);
  if (number !== null) {
    return {
      number,
      filter: `number.eq.${number},title.ilike.%${number}%,description.ilike.%${number}%`,
    };
  }
  return {
    number: null,
    filter: text ? `title.ilike.%${text}%,description.ilike.%${text}%` : null,
  };
}

/** Exact card-number matches first, preserving the caller's order
 *  (newest `updated_at`) within each group; a no-op for text queries. */
export function rankCardNumberFirst<T extends { number: number | null }>(
  hits: T[],
  cardNumber: number | null,
): T[] {
  if (cardNumber === null) return hits;
  return [...hits].sort(
    (a, b) => (a.number === cardNumber ? 0 : 1) - (b.number === cardNumber ? 0 : 1),
  );
}
