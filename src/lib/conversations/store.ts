// The person's conversations, once for the whole app: the left pane, Home and
// the open conversation read the same list. Kept on the device for offline.
import { isServer } from '@solidjs/web';
import { createSignal } from 'solid-js';

import { cacheGet, cachePut } from '../cache';
import { connectivity } from '../offline-state';
import { markConversationRead, readConversations, type Conversation } from './api';

const KEY = 'conversations';

const [list, setList] = createSignal<Conversation[] | null>(null, { ownedWrite: true });

/** Null until something is known, from the device or the server. */
export const conversations = list;
/** The server has said which there are, at least once since the start. */
const [answered, setAnswered] = createSignal(false, { ownedWrite: true });
export const conversationsAnswered = answered;
export const conversationById = (id: string) => list()?.find((one) => one.id === id);

export const conversationName = (one: Pick<Conversation, 'kind' | 'name' | 'people'>): string =>
  one.kind === 'channel'
    ? one.name
    : (one.people ?? []).map((person) => person.name).join(', ') || 'You';

/** As it reads in a sentence: `#name`, or the people. */
export const conversationTitle = (one: Pick<Conversation, 'kind' | 'name' | 'people'>): string =>
  one.kind === 'channel' ? `#${one.name}` : conversationName(one);

/** Whether it calls for me: everything in a direct message, and in a channel
 *  only when I am named, unless I asked for more or for less. */
export const calls = (one: Conversation): boolean =>
  one.unread > 0 && one.level !== 'none' && (one.kind === 'dm' || one.named || one.level === 'all');

const byName = (a: Conversation, b: Conversation) =>
  conversationName(a).localeCompare(conversationName(b));
export const channelsOf = (all: readonly Conversation[], workspaceId: string | null) =>
  all.filter((one) => one.kind === 'channel' && one.workspace_id === workspaceId).sort(byName);
/** The one with the latest word first. */
export const directsOf = (all: readonly Conversation[], workspaceId?: string | null) =>
  all
    .filter((one) => one.kind === 'dm' && (!workspaceId || one.workspace_id === workspaceId))
    .sort((a, b) => (b.last_at ?? '').localeCompare(a.last_at ?? '') || byName(a, b));

// ── reading the list ───────────────────────────────────────────────────────
// Moves on when the account does, so an answer for the last one cannot land.
let generation = 0;
let reading: Promise<void> | null = null;
let again = false;

/** One read at a time; what is asked for meanwhile is one more after it. */
export function refreshConversations(): Promise<void> {
  if (reading) {
    again = true;
    return reading;
  }
  const at = generation;
  reading = readConversations()
    .then((rows) => {
      if (at !== generation) return;
      const shown = rows.map(withReads);
      setList(shown);
      setAnswered(true);
      cachePut(KEY, shown);
    })
    .finally(() => {
      reading = null;
      if (again) {
        again = false;
        void refreshConversations().catch(() => {});
      }
    });
  return reading;
}

/** For this account: what the device has, then the server. */
export async function startConversations(): Promise<void> {
  forgetConversations();
  const at = generation;
  const saved = await cacheGet<Conversation[]>(KEY).catch(() => null);
  if (at === generation && saved && !list()) setList(saved);
  await refreshConversations().catch(() => {});
}

export function forgetConversations(): void {
  generation += 1;
  reading = null;
  again = false;
  readTo.clear();
  setList(null);
  setAnswered(false);
}

// ── reading a conversation ─────────────────────────────────────────────────
/** How far I have read here, also before the server has heard of it. */
const readTo = new Map<string, number>();
const waiting = new Map<string, number>();
let sending: ReturnType<typeof setTimeout> | undefined;

function withReads(one: Conversation): Conversation {
  const mine = readTo.get(one.id) ?? 0;
  return mine >= one.last_seq && one.unread > 0 ? { ...one, unread: 0, named: false } : one;
}

/** The person has seen everything up to `seq`. */
export function sawUpTo(channelId: string, seq: number): void {
  const known = conversationById(channelId);
  const before = Math.max(readTo.get(channelId) ?? 0, known?.last_read_seq ?? 0);
  if (seq <= before && !known?.named) return;
  readTo.set(channelId, Math.max(seq, before));
  setList((all) =>
    all
      ? all.map((one) =>
          one.id === channelId && seq >= one.last_seq ? { ...one, unread: 0, named: false } : one,
        )
      : all,
  );
  waiting.set(channelId, Math.max(seq, waiting.get(channelId) ?? 0));
  sending ??= setTimeout(sendReads, 800);
}

function sendReads(): void {
  clearTimeout(sending);
  sending = undefined;
  const now = [...waiting];
  waiting.clear();
  if (connectivity() === 'offline') return;
  for (const [id, to] of now) void markConversationRead(id, to).catch(() => {});
}
// Closing the tab right after reading must not lose it.
if (!isServer) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && waiting.size > 0) sendReads();
  });
}

// ── news of one conversation ───────────────────────────────────────────────
/** The message that is new or changed; null when anything may have. */
type Listener = (messageId: string | null) => void;
const listeners = new Map<string, Set<Listener>>();

export function onConversationNews(channelId: string, listener: Listener): () => void {
  const set = listeners.get(channelId) ?? new Set();
  listeners.set(channelId, set.add(listener));
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(channelId) === set) listeners.delete(channelId);
  };
}

export function tellConversation(channelId: string, messageId: string | null): void {
  for (const listener of listeners.get(channelId) ?? []) listener(messageId);
}

/** The connection was away: every open conversation looks again. */
export function tellEveryConversation(): void {
  for (const id of listeners.keys()) tellConversation(id, null);
}
