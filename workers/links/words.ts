// What a page says about itself in its head (Open Graph, else its title).
// The page is a stranger's: the text is read once from start to end, and no
// step ever goes back, so no page can make this slow.

export type PageWords = { site: string; title: string; description: string };

const LONGEST = 4000;
const space = (char: string | undefined) => char !== undefined && char <= ' ';

/** The attributes of the tag whose name ends at `at`, and where it ends. */
function attributes(html: string, at: number): [Map<string, string>, number] {
  const found = new Map<string, string>();
  const skip = () => {
    while (space(html[at])) at += 1;
  };
  while (at < html.length) {
    skip();
    if (html[at] === '>') return [found, at + 1];
    if (html[at] === '/' || html[at] === '=') {
      at += 1;
      continue;
    }
    const from = at;
    while (at < html.length && !space(html[at]) && !'=/>'.includes(html[at]!)) at += 1;
    const name = html.slice(from, Math.min(at, from + 100)).toLowerCase();
    skip();
    if (html[at] !== '=') continue;
    at += 1;
    skip();
    const quote = html[at];
    let start = at;
    if (quote === '"' || quote === "'") {
      start = at + 1;
      at = html.indexOf(quote, start);
      // Never closed: the rest of the page is this value.
      if (at === -1) return [found, html.length];
    } else {
      while (at < html.length && !space(html[at]) && html[at] !== '>') at += 1;
    }
    if (name && !found.has(name)) found.set(name, html.slice(start, Math.min(at, start + LONGEST)));
    if (quote === '"' || quote === "'") at += 1;
  }
  return [found, at];
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  middot: '·',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
};

/** One line of plain words. It is only ever drawn as text. */
function words(value: string | undefined, max: number): string {
  const plain = (value ?? '')
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,8}));/gi, (all, dec, hex, name) => {
      if (name) return NAMED[String(name).toLowerCase()] ?? all;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    // Characters that are not seen, or turn the direction of the line.
    .replace(/[\s\p{Cc}\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]+/gu, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}

export function pageWords(html: string, host: string): PageWords | null {
  const said = new Map<string, string>();
  let title: string | undefined;
  const tag = /<(meta|title)(?=[\s/>])/gi;
  for (let hit = tag.exec(html); hit; hit = tag.exec(html)) {
    const [at, end] = attributes(html, tag.lastIndex);
    tag.lastIndex = end;
    if (hit[1]!.toLowerCase() === 'title') {
      title ??= html.slice(end, end + 1000).split('<', 1)[0];
      continue;
    }
    const key = (at.get('property') ?? at.get('name') ?? '').toLowerCase();
    const content = at.get('content');
    if (key && content && !said.has(key)) said.set(key, content);
  }
  const first = (...keys: string[]) => keys.map((key) => said.get(key)).find(Boolean);
  const name = words(first('og:title', 'twitter:title') ?? title, 140);
  if (!name) return null;
  return {
    site: words(first('og:site_name'), 60) || host.replace(/^www\./, ''),
    title: name,
    description: words(first('og:description', 'twitter:description', 'description'), 240),
  };
}
