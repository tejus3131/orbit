import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Conversation } from './api';

const server = vi.hoisted(() => ({ rows: [] as unknown[], marked: [] as [string, number][] }));
vi.mock('./api', () => ({
  readConversations: async () => server.rows,
  markConversationRead: async (id: string, seq: number) => {
    server.marked.push([id, seq]);
  },
}));
vi.mock('../cache', () => ({ cacheGet: async () => null, cachePut: () => {} }));

import {
  calls,
  conversationById,
  conversationTitle,
  directsOf,
  forgetConversations,
  onConversationNews,
  refreshConversations,
  sawUpTo,
  tellConversation,
} from './store';

const one = (over: Partial<Conversation>): Conversation =>
  ({
    id: 'c1',
    workspace_id: 'w1',
    kind: 'dm',
    name: '',
    topic: '',
    private: true,
    archived: false,
    joined: true,
    access: 'post',
    manages: false,
    level: null,
    last_seq: 5,
    last_at: '2027-01-01T00:00:00Z',
    last_read_seq: 3,
    unread: 2,
    named: false,
    people: [],
    ...over,
  }) as Conversation;

beforeEach(() => {
  forgetConversations();
  server.marked = [];
});

describe('what calls for me', () => {
  it('is everything in a direct message, and a channel only when I am named', () => {
    expect(calls(one({}))).toBe(true);
    expect(calls(one({ level: 'none' }))).toBe(false);
    expect(calls(one({ kind: 'channel' }))).toBe(false);
    expect(calls(one({ kind: 'channel', named: true }))).toBe(true);
    expect(calls(one({ kind: 'channel', level: 'all' }))).toBe(true);
    expect(calls(one({ unread: 0 }))).toBe(false);
  });
});

describe('the list', () => {
  it('has direct messages with the latest word first, and their names', () => {
    const all = [one({ id: 'old', last_at: '2026-01-01T00:00:00Z' }), one({ id: 'new' })];
    expect(directsOf(all, 'w1').map((row) => row.id)).toEqual(['new', 'old']);
    expect(conversationTitle(one({ kind: 'channel', name: 'design' }))).toBe('#design');
  });

  it('stays read when an answer from before the reading comes in', async () => {
    vi.useFakeTimers();
    server.rows = [one({})];
    await refreshConversations();
    sawUpTo('c1', 5);
    expect(conversationById('c1')?.unread).toBe(0);
    await refreshConversations();
    expect(conversationById('c1')?.unread).toBe(0);
    sawUpTo('c1', 4);
    await vi.advanceTimersByTimeAsync(900);
    expect(server.marked).toEqual([['c1', 5]]);
    server.rows = [one({ last_seq: 6, unread: 1 })];
    await refreshConversations();
    expect(conversationById('c1')?.unread).toBe(1);
    vi.useRealTimers();
  });

  it('tells only the conversation the news is about', () => {
    const heard: (string | null)[] = [];
    const stop = onConversationNews('c1', (id) => heard.push(id));
    tellConversation('c2', 'm1');
    tellConversation('c1', 'm2');
    stop();
    tellConversation('c1', 'm3');
    expect(heard).toEqual(['m2']);
  });
});
