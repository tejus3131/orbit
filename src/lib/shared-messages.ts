// A message somebody shared into another one (ADR-0059): whoever can read the
// one it stands in may read it there. The server says so, never this file.
import { createSignal } from 'solid-js';

import { createSupabaseRequestClient } from '../server/supabase';
import { orbitTarget } from './nav/orbit-url';
import { isOnline } from './offline-state';
import { requireUser } from './require-user';

export type SharedMessage = {
  id: string;
  author: { id: string | null; name: string; photo: string | null };
  agent: boolean;
  body: string;
  at: string;
  edited: boolean;
  deleted: boolean;
  /** Whether this reader can go to where it was written, and what that is. */
  canOpen: boolean;
  place: string;
};

const REFERENCE = /\]\((?:message|comment):[0-9a-f-]{36}\)/i;
/** Whether a text links to a message at all: most do not, and ask nothing. */
export function linksToMessage(body: string): boolean {
  if (REFERENCE.test(body)) return true;
  return (body.match(/https?:\/\/[^\s<>)\]]+/g) ?? []).some((address) => {
    const kind = orbitTarget(address.replace(/[.,;:!?'"]+$/, ''))?.kind;
    return kind === 'message' || kind === 'comment';
  });
}

const PLACE: Record<string, string> = {
  dm: 'a direct message',
  channel: 'a private channel',
  board: 'a board',
  card: 'a card',
};
const MOST = 200;
async function readShared(hosts: string[]): Promise<Record<string, SharedMessage[]>> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!(await requireUser(supabase))) return {};
  const { data, error } = await supabase.rpc('shared_messages', { p_hosts: hosts.slice(0, MOST) });
  if (error) throw new Error('Could not read what was shared');
  const out: Record<string, SharedMessage[]> = {};
  for (const row of data) {
    (out[row.host_id] ??= []).push({
      id: row.message_id,
      author: { id: row.author_id, name: row.author_name, photo: row.author_photo },
      agent: row.agent,
      body: row.body,
      at: row.created_at,
      edited: row.edited_at !== null,
      deleted: row.deleted,
      canOpen: row.can_open,
      place: row.place
        ? `${row.place_kind === 'channel' ? '#' : ''}${row.place}`
        : (PLACE[row.place_kind] ?? 'another conversation'),
    });
  }
  return out;
}

/** By message and text: an edit can add or take out a link. */
const held = new Map<string, { at: number; shared: SharedMessage[] }>();
const [changed, setChanged] = createSignal(0, { ownedWrite: true });
/** What is shown is as it is now, so it is asked for again when it comes back. */
const FRESH_MS = 60_000;
let wanted = new Map<string, string>();

export const sharedIn = (host: string, body: string): SharedMessage[] => {
  changed();
  return held.get(`${host} ${body}`)?.shared ?? [];
};

/** Everything asked for at once is one read. */
export function wantShared(host: string, body: string): void {
  const key = `${host} ${body}`;
  const last = held.get(key);
  if (last && Date.now() - last.at < FRESH_MS) return;
  if (wanted.size === 0) queueMicrotask(ask);
  wanted.set(key, host);
}

function ask(): void {
  const now = [...wanted].slice(0, MOST);
  wanted = new Map();
  if (!isOnline()) return;
  void readShared([...new Set(now.map(([, host]) => host))]).then(
    (found) => {
      for (const [key, host] of now) held.set(key, { at: Date.now(), shared: found[host] ?? [] });
      setChanged((n) => n + 1);
    },
    () => {},
  );
}
