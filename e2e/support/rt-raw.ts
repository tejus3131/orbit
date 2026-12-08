// Card #294's raw-wire helper: a REAL supabase-js client in the test
// process (Node) joining a private data topic exactly the way the v2
// transport does — token on the socket before subscribe, version read
// first — but with NO app code: no fold, no poll, no rejoin. That is
// the point: a channel wired here is by construction "a client that
// ignores rotate" (RFC § Topic versions), and the wire-level verdicts
// (0 events after a revocation commit, a refused join, a refused send)
// don't depend on any surface's behavior.
//
// Tokens come from the journeys' own storage states (e2e/.auth/<role>.json
// — what auth.setup.ts saved from a real magic-link sign-in), so these
// clients authenticate exactly as the seeded seats do. Publishable-key
// surface only: the client is created with the stack's publishable key.
import { readFileSync } from 'node:fs';

import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';

import { localStack } from './stack';

/** The access token a journey seat's storage state holds. The app
 *  persists the supabase session as the `sb-<ref>-auth-token` COOKIE
 *  (supabase-ssr, `base64-` prefixed JSON — the app runs on the server,
 *  so the session cannot live in localStorage). */
export function tokenFromStorageState(statePath: string): string {
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
    cookies?: { name: string; value: string }[];
    origins?: { localStorage?: { name: string; value: string }[] }[];
  };
  // @supabase/ssr chunks the session cookie past ~3 KB into
  // `sb-…-auth-token.0`, `.1`, … — reassemble in chunk order (the same
  // rule network.ts's fixture reader runs on).
  const parts = (state.cookies ?? [])
    .filter((c) => /sb-.*-auth-token(\.\d+)?$/.test(c.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (parts.length > 0) {
    try {
      const joined = parts
        .map((c) => c.value)
        .join('')
        .trim();
      const raw = joined.startsWith('base64-')
        ? Buffer.from(joined.slice('base64-'.length), 'base64url').toString('utf8')
        : decodeURIComponent(joined);
      const session = JSON.parse(raw) as {
        access_token?: unknown;
        currentSession?: { access_token?: unknown };
      };
      const token = session.access_token ?? session.currentSession?.access_token;
      if (typeof token === 'string' && token.length > 0) return token;
    } catch {
      // fall through to the localStorage shapes
    }
  }
  for (const origin of state.origins ?? []) {
    for (const entry of origin.localStorage ?? []) {
      if (!entry.name.includes('-auth-token')) continue;
      try {
        const session = JSON.parse(entry.value) as {
          access_token?: unknown;
          currentSession?: { access_token?: unknown };
        };
        const token = session.access_token ?? session.currentSession?.access_token;
        if (typeof token === 'string' && token.length > 0) return token;
      } catch {
        // not the session entry — keep looking
      }
    }
  }
  throw new Error(`rt-raw: no supabase session in ${statePath}`);
}

export type RawViewer = {
  client: SupabaseClient;
  channel: RealtimeChannel;
  /** The topic the channel joined (board:<id>:<version>). */
  topic: string;
  /** Broadcast payloads received since the join, in arrival order. */
  events: unknown[];
  /** Resolves SUBSCRIBED, or rejects with the terminal status
   *  (CHANNEL_ERROR / TIMED_OUT — a refused join). */
  joined: Promise<'SUBSCRIBED'>;
};

/** The board topic's current version as THIS caller sees it — read over
 *  an AUTHENTICATED PostgREST call (the seat's token; `realtime.setAuth`
 *  only affects the socket, and an unauthenticated read would error and
 *  masquerade as "no row"). A missing (RLS-hidden) row reads as null —
 *  exactly the removed-member signal the journeys assert on; a failed
 *  read THROWS, never masquerades. */
export async function readBoardTopicVersion(
  statePath: string,
  boardId: string,
): Promise<number | null> {
  const stack = localStack();
  const url =
    `${stack.apiUrl}/rest/v1/realtime_topic_versions?select=version` +
    `&scope=eq.board&scope_id=eq.${boardId}`;
  const res = await fetch(url, {
    headers: {
      apikey: stack.publishableKey,
      authorization: `Bearer ${tokenFromStorageState(statePath)}`,
    },
  });
  if (!res.ok) throw new Error(`rt-raw: version read failed (HTTP ${res.status})`);
  const rows = (await res.json()) as { version?: unknown }[];
  const version = Number(rows[0]?.version);
  return Number.isFinite(version) ? version : null;
}

/** Join `board:<id>:<version>` on a fresh client authenticated as
 *  `statePath`'s seat. `version` null = read the current one first (the
 *  transport's own rule); an explicit version joins THAT name — the
 *  rotate-ignoring and refused-join shapes pass a stale one. */
export async function joinBoardTopic(
  statePath: string,
  boardId: string,
  version: number | null = null,
): Promise<RawViewer> {
  const stack = localStack();
  const client = createClient(stack.apiUrl, stack.publishableKey, {
    realtime: { params: { eventsPerSecond: 1000 } },
  });
  const token = tokenFromStorageState(statePath);
  // Session before subscribe (L1): the token is on the socket before
  // the private join fires.
  client.realtime.setAuth(token);
  const v = version ?? (await readBoardTopicVersion(statePath, boardId)) ?? 1;
  const topic = `board:${boardId}:${v}`;
  const channel = client.channel(topic, { config: { private: true } });
  const viewer: RawViewer = { client, channel, topic, events: [], joined: null as never };
  channel.on('broadcast', { event: '*' }, (message: { payload?: unknown }) => {
    viewer.events.push(message?.payload ?? null);
  });
  viewer.joined = new Promise<'SUBSCRIBED'>((resolve, reject) => {
    channel.subscribe((status: string) => {
      if (status === 'SUBSCRIBED') resolve('SUBSCRIBED');
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(new Error(status));
    });
  });
  return viewer;
}

/** Leave and shut the client's socket down (journey cleanup). */
export async function closeViewer(viewer: RawViewer): Promise<void> {
  await viewer.client.removeChannel(viewer.channel);
  await viewer.client.realtime.disconnect();
}

/** Delete the seat's own chat messages whose body starts with `prefix` —
 *  the burst journeys' restore (RLS allows the author; direct REST, no
 *  UI gestures). Returns the number of rows deleted. */
export async function deleteBurstMessages(
  statePath: string,
  boardId: string,
  prefix: string,
): Promise<number> {
  const stack = localStack();
  const token = tokenFromStorageState(statePath);
  const headers = {
    apikey: stack.publishableKey,
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    prefer: 'return=representation',
  };
  const list = await fetch(
    `${stack.apiUrl}/rest/v1/messages?select=id&board_id=eq.${boardId}&card_id=is.null&body=like.${prefix}*`,
    { headers },
  );
  if (!list.ok) throw new Error(`rt-raw: burst list failed (HTTP ${list.status})`);
  const rows = (await list.json()) as { id: string }[];
  if (rows.length === 0) return 0;
  const del = await fetch(
    `${stack.apiUrl}/rest/v1/messages?id=in.(${rows.map((r) => r.id).join(',')})`,
    { method: 'DELETE', headers },
  );
  if (!del.ok) throw new Error(`rt-raw: burst delete failed (HTTP ${del.status})`);
  return rows.length;
}

/** Write through the table the trigger watches — the RFC's "triggers
 *  fire for every writer" parity (direct SQL is a sanctioned writer),
 *  authenticated as the storage state's seat. Returns the ACK time the
 *  latency rows measure against. */
export async function writeCardTitle(
  statePath: string,
  cardId: string,
  title: string,
): Promise<number> {
  const stack = localStack();
  const res = await fetch(`${stack.apiUrl}/rest/v1/cards?id=eq.${cardId}`, {
    method: 'PATCH',
    headers: {
      apikey: stack.publishableKey,
      authorization: `Bearer ${tokenFromStorageState(statePath)}`,
      'content-type': 'application/json',
      prefer: 'return=minimal',
    },
    body: JSON.stringify({ title }),
  });
  if (!res.ok) throw new Error(`rt-raw: card write failed (HTTP ${res.status})`);
  return Date.now();
}
