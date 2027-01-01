// Server-only: web push without dependencies — RFC 8291 (aes128gcm) message
// encryption and RFC 8292 (VAPID) signing on WebCrypto, which runs in both
// workerd and Node. The service worker's `push` handler turns these into
// OS-level notifications that work even when the site is closed.
import 'server-only';

import { env } from 'virtual:solid-env/server';

import { sendEvents } from './events';
import { runDetached } from './exceptions';
import { createSupabaseServiceClient } from './supabase';
import { brand } from '../lib/brand';
import { logError } from '../lib/logger';

/** What the service worker needs to raise a notification: it shows
 *  `title`/`body` and navigates to `url` when clicked. */
export type PushPayload = {
  title: string;
  body: string;
  url: string;
  /** One line on the lock screen for each thing: a talk, a card, a board. */
  tag: string;
  /** Who it is from, for the picture beside it. */
  name?: string;
  photo?: string;
  /** How much waits in the person's list, for the mark on the app's icon. */
  unread?: number;
  /** Shown even with Orbit in front: the test from the settings. */
  always?: boolean;
};

type SubRow = { endpoint: string; p256dh: string; auth: string };

/** A page in front is known for 20 seconds after its last word (0190), and the
 *  Worker may go on for 30 after its answer. */
const LOOK_AGAIN_MS = 21_000;

const encoder = new TextEncoder();
const b64url = (buffer: ArrayBuffer | Uint8Array): string => {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export function keysReady(): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

/** base64url → bytes (an ArrayBuffer-backed Uint8Array, which is what
 *  WebCrypto's BufferSource types want). */
function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(base64 + padding);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** The VAPID signing keypair, imported once per request. */
async function vapidKeys(): Promise<{ sign: CryptoKey; publicKey: string }> {
  const raw = fromBase64Url(env.VAPID_PUBLIC_KEY!);
  if (raw.length !== 65 || raw[0] !== 4)
    throw new Error('VAPID_PUBLIC_KEY: expected a 65-byte uncompressed P-256 point');
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64url(raw.subarray(1, 33)),
    y: b64url(raw.subarray(33, 65)),
    d: b64url(fromBase64Url(env.VAPID_PRIVATE_KEY!)),
  };
  const sign = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  return { sign, publicKey: env.VAPID_PUBLIC_KEY! };
}

/** RFC 8292: the ES256 JWT in the Authorization header. Exported for the
 *  roundtrip test (signature verification against the public key). */
export async function vapidJwt(endpoint: string): Promise<string> {
  const { sign } = await vapidKeys();
  const header = b64url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: env.VAPID_SUBJECT ?? 'mailto:support@orbit.tejusgupta.dev',
      }),
    ),
  );
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    sign,
    encoder.encode(`${header}.${claims}`),
  );
  return `${header}.${claims}.${b64url(signature)}`;
}

const hmac = async (
  key: BufferSource,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  const imported = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, data));
};

/** The bytes after one another, and a last 0x01 where HKDF-Expand wants one. */
const join = (...parts: (Uint8Array | number[])[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** What is new for every push. Only the test gives its own, from the RFC. */
type Once = { salt: Uint8Array<ArrayBuffer>; keys: CryptoKeyPair };

/** Encrypt the payload for one subscription: RFC 8291 section 3.4, in the
 *  aes128gcm coding of RFC 8188. The push service cannot tell a wrong body from
 *  a right one and answers 201 to both; the browser drops a wrong one without a
 *  word. So push.test.ts compares with the example printed in the RFC. */
export async function encryptPayload(
  sub: Pick<SubRow, 'p256dh' | 'auth'>,
  plaintext: Uint8Array,
  once?: Once,
): Promise<Uint8Array<ArrayBuffer>> {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const keys = once?.keys ?? (await crypto.subtle.generateKey(curve, true, ['deriveBits']));
  const salt = once?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const theirs = fromBase64Url(sub.p256dh);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const secret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, curve, false, []) },
    keys.privateKey,
    256,
  );
  // Both secrets and both public keys go into the key.
  const both = await hmac(fromBase64Url(sub.auth), new Uint8Array(secret));
  const input = await hmac(both, join(encoder.encode('WebPush: info\0'), theirs, ours, [1]));
  const prk = await hmac(salt, input);
  const cek = await hmac(prk, join(encoder.encode('Content-Encoding: aes128gcm\0'), [1]));
  const nonce = await hmac(prk, join(encoder.encode('Content-Encoding: nonce\0'), [1]));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce.slice(0, 12) },
    await crypto.subtle.importKey('raw', cek.slice(0, 16), 'AES-GCM', false, ['encrypt']),
    // One record: the text and the mark of the last record.
    join(plaintext, [2]),
  );
  // salt (16) | record size (4) | length of the key (1) | our public key (65)
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, 4096);
  return join(salt, size, [ours.length], ours, new Uint8Array(sealed));
}

/** Send one push. Returns the push service's answer: 410 and 404 mean the
 *  browser no longer takes them. */
async function sendOne(sub: SubRow, payload: PushPayload): Promise<number> {
  // The SW is a static file with no build step — the brand name rides in
  // the payload's title (the SW's literal is only a fallback).
  const withTitle = { ...payload, title: payload.title || brand.name };
  const body = await encryptPayload(sub, encoder.encode(JSON.stringify(withTitle)));
  const { publicKey } = await vapidKeys();
  const jwt = await vapidJwt(sub.endpoint);
  const response = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      TTL: '86400',
      Urgency: 'high',
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      Authorization: `vapid t=${jwt}, k=${publicKey}`,
    },
    body,
  });
  void response.body?.cancel();
  return response.status;
}

/**
 * Push `payload` to every browser subscription of these users. Best effort
 * by contract: failures are logged, never thrown — notifications rows are
 * the source of truth and pushes are the delivery nicety. Dead endpoints
 * are pruned so they don't linger.
 */
export async function pushToUsers(
  userIds: string[],
  payload: PushPayload,
  again = false,
): Promise<'sent' | 'quiet' | 'nowhere'> {
  const unique = [...new Set(userIds)].filter(Boolean);
  if (unique.length === 0 || !keysReady()) return 'nowhere';
  try {
    const supabase = createSupabaseServiceClient();
    // Respect do-not-disturb: no pushes while a status with DND is in
    // effect (an expired status no longer counts). Status lives on the
    // person teams (0145); every team of the account wears the same one.
    const { data: statuses } = await supabase
      .from('teams')
      .select('account_id, status_clear_at')
      .eq('kind', 'person')
      .eq('status_dnd', true)
      .in('account_id', unique);
    const silenced = new Set(
      ((statuses ?? []) as { account_id: string; status_clear_at: string | null }[])
        .filter(
          (row) =>
            row.status_clear_at === null || new Date(row.status_clear_at).getTime() > Date.now(),
        )
        .map((row) => row.account_id),
    );
    // In front of somebody on any device, the page itself says it (0189).
    const { data: pages } = payload.always
      ? { data: [] }
      : await supabase
          .from('pages_in_front')
          .select('account_id')
          .gt('until', new Date().toISOString())
          .in('account_id', unique);
    const inFront = new Set((pages ?? []).map((row) => row.account_id));
    if (inFront.size > 0 && !again) void runDetached(pushIfMissed([...inFront], payload));
    const recipients = unique.filter((id) => !silenced.has(id) && !inFront.has(id));
    if (recipients.length === 0) return 'quiet';
    const { data: subs } = await supabase
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .in('user_id', recipients);
    const rows = (subs ?? []) as SubRow[];
    if (rows.length === 0) return 'nowhere';
    // Every caller names one person: the count is theirs.
    const { count } = unique[1]
      ? { count: null }
      : await supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('account_id', recipients[0]!)
          .is('seen_at', null);
    const full = count === null ? payload : { ...payload, unread: count };
    const results = await Promise.allSettled(rows.map((sub) => sendOne(sub, full)));
    const answers = results.map((result) =>
      result.status === 'fulfilled' ? result.value : 'unreachable',
    );
    const gone = (status: number | string) => status === 404 || status === 410;
    const dead = rows.filter((_, index) => gone(answers[index]!));
    const taken = answers.filter((status) => typeof status === 'number' && status < 300).length;
    sendEvents([
      {
        event: 'push_sent',
        properties: {
          people: recipients.length,
          silenced: silenced.size,
          devices: rows.length,
          taken,
          gone: dead.length,
          refused: rows.length - taken - dead.length,
          statuses: [...new Set(answers.map(String))],
        },
      },
    ]);
    if (dead.length > 0) {
      await supabase
        .from('push_subscriptions')
        .delete()
        .in(
          'endpoint',
          dead.map((sub) => sub.endpoint),
        );
    }
    return taken > 0 ? 'sent' : 'nowhere';
  } catch (error) {
    logError('pushToUsers', 'push_failed', error);
    return 'nowhere';
  }
}

/** Held back for a page in front. They may have left it a moment later, or the
 *  phone put it to sleep before it could say so: whoever is gone by then, and has
 *  not read it, gets the push after all. */
async function pushIfMissed(accounts: string[], payload: PushPayload): Promise<void> {
  try {
    const since = new Date(Date.now() - 5_000).toISOString();
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
    const { data } = await createSupabaseServiceClient()
      .from('notifications')
      .select('account_id')
      .in('account_id', accounts)
      .is('seen_at', null)
      .gt('created_at', since);
    const missed = new Set(((data ?? []) as { account_id: string }[]).map((row) => row.account_id));
    for (const account of missed) await pushToUsers([account], payload, true);
  } catch (error) {
    logError('pushIfMissed', 'push_failed', error);
  }
}
