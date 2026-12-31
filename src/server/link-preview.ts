// Server-only: what a public web page says about itself (ADR-0052). Orbit never
// opens the page: the links Worker does (workers/links), which holds no secret.
// Anything that goes wrong means no preview, and the link stays a link.
import 'server-only';

import type { LinkPreview } from '../lib/link-preview';
import { takeKeyedLimit, type KeyedLimitClient } from './rate-limit';

const KEEP_SECONDS = 24 * 60 * 60;
const AGAIN_SECONDS = 10 * 60;
/** The links Worker gives up on a page after five. */
const WAIT_MS = 7000;

export type LinksWorker = { read(address: string): Promise<unknown> };
type Shelf = Pick<Cache, 'match' | 'put'>;

/** The binding, on Cloudflare. The name is kept from the bundler, as in
 *  exceptions.ts: Node (tests, local) has neither the module nor the Worker. */
async function linksWorker(): Promise<LinksWorker | null> {
  try {
    const runtime = 'cloudflare:workers';
    const { env } = (await import(/* @vite-ignore */ runtime)) as { env?: { LINKS?: LinksWorker } };
    return env?.LINKS ?? null;
  } catch {
    return null;
  }
}

/** The address as it is asked for and kept. What may be opened is decided by
 *  the links Worker. */
function webAddress(raw: string): string | null {
  if (raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    url.hash = '';
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** Only the words we know, whatever came back. */
function wordsOf(answer: unknown, url: string): LinkPreview | null {
  const said = (answer ?? {}) as Record<string, unknown>;
  const line = (key: string, max: number) =>
    typeof said[key] === 'string' ? said[key].slice(0, max) : '';
  const title = line('title', 140);
  return title
    ? { url, site: line('site', 60), title, description: line('description', 240) }
    : null;
}

async function ask(worker: LinksWorker, url: string): Promise<LinkPreview | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), WAIT_MS);
  });
  try {
    return wordsOf(await Promise.race([worker.read(url), late]), url);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Read once a day for everybody: the answer holds nothing about who asks. */
export async function readPreview(
  raw: string,
  userId: string,
  limits: () => KeyedLimitClient,
  worker: () => Promise<LinksWorker | null> = linksWorker,
  shelf: Shelf | undefined = (globalThis as { caches?: { default?: Shelf } }).caches?.default,
): Promise<LinkPreview | null> {
  const url = webAddress(raw);
  const links = url && (await worker());
  if (!url || !links) return null;
  const key = `https://link-preview.invalid/?v=2&u=${encodeURIComponent(url)}`;
  const held = await shelf?.match(key).catch(() => undefined);
  if (held) return (await held.json()) as LinkPreview | null;

  // When it cannot be counted, no page is opened.
  const client = limits();
  if ((await takeKeyedLimit(client, 'link_preview', userId, Infinity)) > 0) return null;
  if ((await takeKeyedLimit(client, 'link_preview_site', 'all', Infinity)) > 0) return null;

  const found = await ask(links, url);
  await shelf
    ?.put(
      key,
      Response.json(found, {
        // A page that did not answer gets another chance soon.
        headers: { 'Cache-Control': `max-age=${found ? KEEP_SECONDS : AGAIN_SECONDS}` },
      }),
    )
    .catch(() => {});
  return found;
}
