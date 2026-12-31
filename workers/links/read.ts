// Opens a public web page and reads what it says about itself (ADR-0052).
import { pageWords, type PageWords } from './words';

export type { PageWords };

const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 5000;
const MAX_STEPS = 4;

/** The address as a URL, if it is one of the public web: a name with a dot on
 *  the usual port. Never a number, a local name, one with a password, or one
 *  of ours. Names that lead to a private address are refused by Cloudflare. */
export function publicAddress(raw: string, ownZone: string, base?: string): URL | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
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
  if (host === ownZone || host.endsWith(`.${ownZone}`)) return null;
  url.hash = '';
  return url;
}

/** The start of a page, up to the end of its head. */
async function headOf(answer: Response): Promise<string> {
  const reader = answer.body?.getReader();
  if (!reader) return '';
  const charset = answer.headers.get('content-type')?.match(/charset=["']?([\w-]{1,40})/i)?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset ?? 'utf-8');
  } catch {
    decoder = new TextDecoder();
  }
  const parts: string[] = [];
  let left = MAX_BYTES;
  let tail = '';
  while (left > 0) {
    const { done, value } = await reader.read();
    if (done) break;
    // One piece can be larger than all we want.
    const piece = value.byteLength > left ? value.subarray(0, left) : value;
    left -= piece.byteLength;
    const text = decoder.decode(piece, { stream: true });
    parts.push(text);
    const seen = tail + text;
    if (/<\/head/i.test(seen)) break;
    tail = seen.slice(-6);
  }
  await reader.cancel().catch(() => {});
  return parts.join('');
}

export type Read = {
  /** For the log. It never says which address it was. */
  outcome: string;
  page: PageWords | null;
};
const none = (outcome: string): Read => ({ outcome, page: null });

export async function readPage(
  raw: string,
  ownZone: string,
  open: typeof fetch = fetch,
): Promise<Read> {
  let page = publicAddress(raw, ownZone);
  if (!page) return none('refused-address');
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const answer: Response = await open(page.href, {
        // Each step is looked at like the first address.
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
        page = publicAddress(to, ownZone, page.href);
        if (!page) return none('refused-step');
        continue;
      }
      if (!answer.ok || !/html/i.test(answer.headers.get('content-type') ?? '')) {
        await answer.body?.cancel();
        return none(answer.ok ? 'not-a-page' : `status-${answer.status}`);
      }
      const words = pageWords(await headOf(answer), page.hostname);
      return words ? { outcome: 'read', page: words } : none('no-words');
    }
    return none('steps');
  } catch {
    return none('failed');
  }
}
