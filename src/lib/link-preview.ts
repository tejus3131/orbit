// What a web address in a message leads to: its title and a line about
// it (ADR-0052). Read by the server, kept on this device.
import { readPreview } from '../server/link-preview';
import { createSupabaseRequestClient, createSupabaseServiceClient } from '../server/supabase';
import { cacheGet, cachePut } from './cache';
import { requireUser } from './require-user';

export type LinkPreview = {
  url: string;
  site: string;
  title: string;
  description: string;
};

async function getLinkPreview(url: string): Promise<LinkPreview | null> {
  'use server';
  const user = await requireUser(createSupabaseRequestClient());
  if (!user || typeof url !== 'string') return null;
  return readPreview(url, user.id, createSupabaseServiceClient);
}

const HOUR = 60 * 60 * 1000;
type Held = { at: number; preview: LinkPreview | null };
const held = new Map<string, Held>();
const asking = new Map<string, Promise<LinkPreview | null>>();
const fresh = (entry: Held) => Date.now() - entry.at < (entry.preview ? 7 * 24 * HOUR : HOUR);

/** What is known without asking; undefined when nothing is. */
export const knownPreview = (url: string): LinkPreview | null | undefined => held.get(url)?.preview;

/** Null when the page says nothing about itself, or cannot be reached. */
export function linkPreview(url: string): Promise<LinkPreview | null> {
  const known = held.get(url);
  if (known && fresh(known)) return Promise.resolve(known.preview);
  const running = asking.get(url);
  if (running) return running;
  const key = `link:${url}`;
  const answer = (async () => {
    const saved = await cacheGet<Held>(key).catch(() => null);
    if (saved && fresh(saved)) {
      held.set(url, saved);
      return saved.preview;
    }
    try {
      const entry = { at: Date.now(), preview: await getLinkPreview(url) };
      held.set(url, entry);
      cachePut(key, entry);
      return entry.preview;
    } catch {
      // Offline: an old answer is better than none.
      return saved?.preview ?? null;
    }
  })().finally(() => asking.delete(url));
  asking.set(url, answer);
  return answer;
}
