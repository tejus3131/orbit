// A card's links and its claim, as the app reads them. The server owns both
// (0155); linkKey mirrors its card_link_key so a link can show at once and a
// double can be named before it is sent.

export type CardLink = { url: string; title?: string; key: string };
/** Who is working on a card, and until when. `key` is the server's own. */
export type CardClaim = {
  label: string | null;
  connection_name?: string | null;
  expires_at: string;
  key: string;
};

/** What makes two links the same; null when it is not a web address. */
export function linkKey(raw: string): string | null {
  const url = raw.trim();
  const parts = /^(https?):\/\/([^\s/?#@]+)([/?#]\S*)?$/i.exec(url);
  if (!parts || raw.length > 2000) return null;
  const host = parts[2]!
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/:(80|443)$/, '');
  let rest = parts[3] ?? '';
  if (host === 'github.com') {
    // A pull request's files, checks and comments are still that pull request.
    const gh = /^\/([^/?#]+)\/([^/?#]+)\/(pull|issues)\/([0-9]+)([/?#]|$)/.exec(rest);
    if (gh) return `github.com/${gh[1]!.toLowerCase()}/${gh[2]!.toLowerCase()}/${gh[3]}/${gh[4]}`;
  }
  if (!/#[/!]/.test(rest)) rest = rest.replace(/#.*$/, '');
  return host + rest.replace(/\/+$/, '');
}

/** The words on a link: its title, `app#12` for a pull request or issue, or
 *  the address without what every address has. */
export function linkLabel(link: CardLink): string {
  if (link.title) return link.title;
  const gh = /^github\.com\/[^/]+\/([^/]+)\/(?:pull|issues)\/(\d+)$/.exec(link.key);
  return gh ? `${gh[1]}#${gh[2]}` : link.key;
}

/** The claim while it holds. An expired one is no claim: nothing cleans up
 *  after a run that crashed. */
export const liveClaim = (claim: CardClaim | null | undefined, now: number): CardClaim | null =>
  claim && Date.parse(claim.expires_at) > now ? claim : null;

/** A finished card waits for nobody and is worked on by nobody. */
export const FINISHED = { claim: null, needs_you: false } as const;

/** What a person may change beside the card's own words: its links, an agent's
 *  claim, and the "needs you" an agent set. */
export type CardMark =
  { link: { url: string } } | { unlink: string } | { release: true } | { seen: true };

/** The card's links and claim after a mark: the board's rows and the store's
 *  take the same step. */
export function marked(
  card: { links: CardLink[] | null | undefined; claim: CardClaim | null },
  change: CardMark,
): { links: CardLink[]; claim: CardClaim | null; needs_you?: false } {
  const links = card.links ?? [];
  if ('seen' in change) return { links, claim: card.claim, needs_you: false };
  if ('release' in change) return { links, claim: null };
  const key = linkKey('link' in change ? change.link.url : change.unlink);
  const rest = links.filter((link) => link.key !== key);
  if ('unlink' in change || !key) return { links: rest, claim: card.claim };
  return {
    links: rest.length < links.length ? links : [...links, { url: change.link.url, key }],
    claim: card.claim,
  };
}
