// Server-only: what a public web page says about itself (Open Graph), read by
// the Worker, never by the reader's browser (ADR-0052).
import 'server-only';

import type { LinkPreview } from '../lib/link-preview';

const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 5000;
const MAX_HOPS = 4;
const KEEP_SECONDS = 24 * 60 * 60;

/** The address as a URL, if it is one of the public web: a name with a dot on
 *  the usual port. Never a number, a local name or one with a password. */
export function publicAddress(raw: string, base?: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return null;
  // The URL parser writes every form of an IPv4 address as four numbers.
  if (host.startsWith('[') || /^[\d.]+$/.test(host) || !host.includes('.')) return null;
  if (/\.(local|localhost|internal|intranet|lan|home|corp|test|invalid|arpa|onion)$/.test(host))
    return null;
  return raw.length > 2048 ? null : url;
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
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}

export function parsePreview(html: string, page: URL): LinkPreview | null {
  const said = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\s[^>]{1,4000}>/gi)) {
    const at = new Map<string, string>();
    for (const [, name, , double, single, bare] of tag.matchAll(
      /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g,
    ))
      at.set(name!.toLowerCase(), double ?? single ?? bare ?? '');
    const key = (at.get('property') ?? at.get('name') ?? '').toLowerCase();
    const content = at.get('content');
    if (key && content && !said.has(key)) said.set(key, content);
  }
  const first = (...keys: string[]) => keys.map((key) => said.get(key)).find(Boolean);
  const title = words(
    first('og:title', 'twitter:title') ?? html.match(/<title[^>]*>([^<]{1,1000})/i)?.[1],
    140,
  );
  if (!title) return null;
  const picture = words(first('og:image:secure_url', 'og:image', 'twitter:image'), 2048);
  const image = picture ? publicAddress(picture, page.href) : null;
  return {
    url: page.href,
    site: words(first('og:site_name'), 60) || page.hostname.replace(/^www\./, ''),
    title,
    description: words(first('og:description', 'twitter:description', 'description'), 240),
    image: image?.protocol === 'https:' ? image.href : null,
  };
}

/** The start of a page: what it says about itself is in its head. */
async function headOf(answer: Response): Promise<string> {
  const reader = answer.body?.getReader();
  if (!reader) return '';
  const charset = answer.headers.get('content-type')?.match(/charset=["']?([\w-]+)/i)?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset ?? 'utf-8');
  } catch {
    decoder = new TextDecoder();
  }
  let html = '';
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    html += decoder.decode(value, { stream: true });
    if (/<\/head>/i.test(html.slice(-value.byteLength - 8))) break;
  }
  await reader.cancel().catch(() => {});
  return html;
}

async function fetchPreview(start: URL, ownHost: string): Promise<LinkPreview | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let page: URL | null = start;
  for (let hop = 0; page && hop < MAX_HOPS; hop += 1) {
    if (page.hostname === ownHost) return null;
    // Each step of a redirect is checked like the first address.
    const answer: Response = await fetch(page.href, {
      redirect: 'manual',
      signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)',
      },
    });
    const to = answer.status >= 300 && answer.status < 400 && answer.headers.get('location');
    if (to) {
      await answer.body?.cancel();
      page = publicAddress(to, page.href);
      continue;
    }
    if (!answer.ok || !/html/i.test(answer.headers.get('content-type') ?? '')) {
      await answer.body?.cancel();
      return null;
    }
    const found = parsePreview(await headOf(answer), page);
    // It opens the address that was written, not where that one led.
    return found && { ...found, url: start.href };
  }
  return null;
}

/** Read once a day for everybody: the answer holds nothing about who asks. */
export async function readPreview(raw: string, ownHost: string): Promise<LinkPreview | null> {
  const url = publicAddress(raw);
  if (!url) return null;
  url.hash = '';
  const shelf = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const key = `https://link-preview.invalid/?v=1&u=${encodeURIComponent(url.href)}`;
  const held = await shelf?.match(key).catch(() => undefined);
  if (held) return (await held.json()) as LinkPreview | null;
  const found = await fetchPreview(url, ownHost).catch(() => null);
  await shelf
    ?.put(
      key,
      Response.json(found, {
        // A page that did not answer gets another chance soon.
        headers: { 'Cache-Control': `max-age=${found ? KEEP_SECONDS : 600}` },
      }),
    )
    .catch(() => {});
  return found;
}

const PER_MINUTE = 60;
const asked = new Map<string, { minute: number; count: number }>();
/** A ceiling per person, so that nobody uses us to call on other sites. */
export function mayAsk(userId: string, now = Date.now()): boolean {
  const minute = Math.floor(now / 60_000);
  const last = asked.get(userId);
  if (asked.size > 5000) asked.clear();
  const count = last?.minute === minute ? last.count + 1 : 1;
  asked.set(userId, { minute, count });
  return count <= PER_MINUTE;
}
