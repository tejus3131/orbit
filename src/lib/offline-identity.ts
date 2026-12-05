// The offline foundation's persistence half (#254): the last-known
// identity, the saved copies the read-through wrapper serves (offline-
// query.ts), and the pending sign-out that survives the offline
// sign-out. The store mirrors lib/cache.ts's discipline — IndexedDB in
// the browser, an in-memory Map everywhere else (jsdom, old browsers),
// a hard no-op on the server — but it is deliberately NOT user-scoped
// the way cache.ts is: the identity record must be readable when the
// app does not know who is signed in yet (that unreadable-cache problem
// is the bug this module exists to fix). Instead every NON-identity key
// is namespaced by the current identity's id, so another account's
// records are unreachable and purged the moment the identity changes.
//
// The pending sign-out lives in localStorage, not IndexedDB: it must
// read synchronously at boot, before any wrapped query decides whether
// to touch the network — while it is set, no wrapped read uses the
// session at all, which is what makes the eventual server-side sign-out
// happen BEFORE anything else uses it.
import { isServer } from '@solidjs/web';

import { cacheHoldForScope, cachePurge, cacheSetUser } from './cache';
import { outboxPurgeUser } from './outbox-store';
import { releaseLocalPushSubscription } from './push-release';
import { armSignOut } from './session-events';
import { browserClient } from './supabase-client';

const DB_NAME = 'orbit-offline';
const STORE = 'saved';
/** Bump to wipe the saved copies on upgrade (shapes change with it). */
const VERSION = 1;

/** The identity record's fixed key. Every other key is stored as
 *  `${identityId}:${key}` — see scope(). */
export const IDENTITY_KEY = 'me';

/** localStorage flag: a sign-out happened while offline and the server
 *  session must end as soon as the network returns. The value is the
 *  sign-out's SCOPE ('local' — this device — or 'global' — every
 *  session). Sync on purpose — the boot-time read must not await
 *  anything. */
const PENDING_SIGNOUT_KEY = 'orbit-pending-signout';
type PendingScope = 'local' | 'global';
/** The auth cookies the sign-out removed, as a cookie header: the server
 *  needs them to revoke the session once it is reachable. */
const KEPT_COOKIES_KEY = 'orbit-pending-signout-session';

type Entry = { at: number; value: unknown };

interface Backend {
  get(key: string): Promise<Entry | null>;
  put(key: string, entry: Entry): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

function memoryBackend(): Backend {
  const map = new Map<string, Entry>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async put(key, entry) {
      map.set(key, entry);
    },
    async delete(key) {
      map.delete(key);
    },
    async clear() {
      map.clear();
    },
  };
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      const request = indexedDB.open(DB_NAME, VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        // A version bump wipes: saved shapes are not migrated, they are
        // refetched — the same rule as cache.ts.
        for (const name of Array.from(db.objectStoreNames)) {
          db.deleteObjectStore(name);
        }
        db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      // A store that fails to open is no store — degrade to memory,
      // never to a broken read.
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

function idbBackend(): Promise<Backend> {
  return openDb().then((db) => {
    if (!db) return memoryBackend();
    const withStore = <T>(
      mode: IDBTransactionMode,
      work: (store: IDBObjectStore) => IDBRequest | null,
      collect: (request: IDBRequest | null) => T,
    ): Promise<T> =>
      new Promise((resolve) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(collect(request));
        tx.onabort = tx.onerror = () => resolve(collect(null));
      });
    return {
      get(key) {
        return withStore<Entry | null>(
          'readonly',
          (store) => store.get(key),
          (request) => (request?.result as Entry | undefined) ?? null,
        );
      },
      put(key, entry) {
        return withStore<void>(
          'readwrite',
          (store) => store.put(entry, key),
          () => {},
        );
      },
      delete(key) {
        return withStore<void>(
          'readwrite',
          (store) => store.delete(key),
          () => {},
        );
      },
      clear() {
        return withStore<void>(
          'readwrite',
          (store) => store.clear(),
          () => {},
        );
      },
    };
  });
}

let backendPromise: Promise<Backend> | null = null;

function backend(): Promise<Backend> {
  // On the server there is nothing to save or serve — every call no-ops.
  if (isServer) return Promise.resolve(memoryBackend());
  if (!backendPromise) backendPromise = idbBackend();
  return backendPromise;
}

// ── the identity ─────────────────────────────────────────────────────────

/** The id of the last-known identity, or '' before one is saved. Kept
 *  in memory beside the store so key scoping needs no async read. */
let identityId = '';

/** Resolves once the boot-time identity read has landed. Every
 *  saved-copy read awaits it: on a cold offline reload the FIRST
 *  fallback (a transport-failed read) can reach the store before the
 *  identity's own read resolves — without this gate it would compute
 *  an unscoped key and miss. After boot it is a settled promise; the
 *  await is one microtask, never a roundtrip. */
let identitySeeded: Promise<void> = Promise.resolve();

if (!isServer) {
  // The saved identity scopes keys (and the data cache's user scope)
  // from the very first read — the memory copy is seeded from the
  // store at module load, before hydration's first query can fall
  // back; rememberIdentity keeps it current from real answers.
  identitySeeded = backend().then(async (store) => {
    const entry = await store.get(IDENTITY_KEY);
    const value = entry?.value as { id?: unknown } | undefined;
    if (typeof value?.id === 'string') {
      identityId = value.id;
      // The data cache's user scope too (#254): the offline reload's
      // board seeds read user-scoped keys (board:<id>, boards) as soon
      // as their route mounts — before any session read resolves —
      // and until one does, the saved identity IS this device's truth.
      cacheSetUser(value.id);
    }
  });
  cacheHoldForScope(identitySeeded);
}

/** Read the saved identity record, or null when none is saved. */
export async function lastKnownIdentity<T>(): Promise<T | null> {
  const store = await backend();
  return ((await store.get(IDENTITY_KEY))?.value as T | null) ?? null;
}

/** Save (or, with a null answer, clear) the identity record. A
 *  DIFFERENT id is an account switch on a shared device: the previous
 *  user's saved copies must not survive it — they are unreachable by
 *  key already, and purged here so they do not linger on disk either. */
export function rememberIdentity<T extends { id: string }>(me: T | null): Promise<void> {
  // Chained on the gate: the boot read must not land after this and put
  // the previous id back, and a saved copy written in the same tick must
  // see the new id.
  identitySeeded = identitySeeded.then(() => writeIdentity(me));
  return identitySeeded;
}

async function writeIdentity<T extends { id: string }>(me: T | null): Promise<void> {
  const store = await backend();
  if (!me) {
    await store.delete(IDENTITY_KEY);
    return;
  }
  if (identityId && identityId !== me.id) await purgeIdentityRecords(store);
  identityId = me.id;
  await store.put(IDENTITY_KEY, { at: Date.now(), value: me });
}

/** Drop every namespaced record (the identity record itself stays). */
async function purgeIdentityRecords(store: Backend): Promise<void> {
  // The store has no key iteration in this minimal backend; a clear +
  // re-put of the identity is the honest sweep (the identity is the
  // only record that must survive an account switch, and it is in hand
  // right here).
  const entry = await store.get(IDENTITY_KEY);
  await store.clear();
  if (entry) await store.put(IDENTITY_KEY, entry);
}

// ── the saved copies (offline-query.ts is the only writer) ────────────────

function scope(key: string): string {
  return key === IDENTITY_KEY ? key : identityId ? `${identityId}:${key}` : key;
}

/** Read a saved copy. A miss is null. Awaits the boot seed first so
 *  the scoping is settled before the key is computed. */
export async function savedGet<T>(key: string): Promise<T | null> {
  await identitySeeded;
  const store = await backend();
  return ((await store.get(scope(key)))?.value as T | undefined) ?? null;
}

/** Write a saved copy — or clear it when the answer is null/undefined
 *  (a server "no session" always wins, including over yesterday's copy). */
export async function savedPut(key: string, value: unknown): Promise<void> {
  await identitySeeded;
  const store = await backend();
  if (value === null || value === undefined) {
    await store.delete(scope(key));
    return;
  }
  await store.put(scope(key), { at: Date.now(), value });
}

/** Drop every saved copy — the sign-out path. */
export async function savedClear(): Promise<void> {
  identityId = '';
  const store = await backend();
  await store.clear();
}

// ── the pending sign-out ──────────────────────────────────────────────────

/** True from the moment a sign-out was requested offline until the
 *  server session has actually ended. While set, wrapped reads answer
 *  locally and never touch the network. */
export function pendingSignOut(): boolean {
  return pendingSignOutScope() !== null;
}

/** The pending sign-out's scope — null when none is pending. */
export function pendingSignOutScope(): PendingScope | null {
  if (isServer) return null;
  try {
    const value = localStorage.getItem(PENDING_SIGNOUT_KEY);
    return value === 'global' ? 'global' : value === 'local' ? 'local' : null;
  } catch {
    // Storage blocked — treat as no pending sign-out (the session ends
    // on the next online sign-out instead).
    return null;
  }
}

export function markPendingSignOut(scope: PendingScope): void {
  if (isServer) return;
  try {
    localStorage.setItem(PENDING_SIGNOUT_KEY, scope);
  } catch {
    // Best-effort by design.
  }
}

export function clearPendingSignOut(): void {
  if (isServer) return;
  try {
    localStorage.removeItem(PENDING_SIGNOUT_KEY);
    localStorage.removeItem(KEPT_COOKIES_KEY);
  } catch {
    // Best-effort by design.
  }
}

// ── the local sign-out ────────────────────────────────────────────────────

/** The Supabase auth cookies' name pattern (server/supabase.ts owns the
 *  authoritative jar; client-side clearing is best-effort — HttpOnly
 *  cookies only the server's sign-out response can clear, which is
 *  exactly what the pending flush does). */
const AUTH_COOKIE = /(?:^|;\s*)(sb-[^=]*-auth-token(?:\.\d+)?)=/g;
const AUTH_COOKIE_PAIR = /(?:^|;\s*)(sb-[^=;]*-auth-token(?:\.\d+)?=[^;]*)/g;

type EndSession = (scope: 'local' | 'global', keptCookies: string) => Promise<unknown>;

/** End the server session of a pending sign-out. The flag and the kept
 *  cookies go only once the server has answered; until then they stay
 *  for the next try. True when nothing is left pending. */
export async function flushPendingSignOut(endSession: EndSession): Promise<boolean> {
  const scope = pendingSignOutScope();
  if (!scope) return true;
  let kept = '';
  try {
    kept = localStorage.getItem(KEPT_COOKIES_KEY) ?? '';
  } catch {
    // Storage blocked — nothing was kept.
  }
  try {
    await endSession(scope, kept);
  } catch {
    return false;
  }
  clearPendingSignOut();
  return true;
}

/** Set the auth cookies aside before they are removed. A second sign-out
 *  finds none and must not blank what the first one kept. */
function keepAuthCookies(): void {
  try {
    const kept = Array.from(document.cookie.matchAll(AUTH_COOKIE_PAIR), (match) => match[1]).join(
      '; ',
    );
    if (kept) localStorage.setItem(KEPT_COOKIES_KEY, kept);
  } catch {
    // Storage blocked — the session then ends when it expires.
  }
}

/** Sign this device out locally, right now, without the network:
 *  identity, saved copies, the data cache and the queued edits all go,
 *  the signed-out UI can render immediately, and the pending flag
 *  makes the next online moment end the server session (in the given
 *  scope — this device, or every device) before any wrapped read uses
 *  it again. The server-side half (`endServerSession` in lib/auth.ts)
 *  is passed in by the caller so this module never imports the auth
 *  layer (it sits underneath it). */
export async function signOutLocally(
  userId: string | undefined,
  scope: 'local' | 'global',
  endSession: EndSession,
): Promise<void> {
  markPendingSignOut(scope);
  // #114 — the offline sign-out is as explicit as the online one: arm
  // the broadcast here; it fires when this tab's revalidate flips the
  // session read (instantly — the pending flag makes the read answer
  // locally), and sibling tabs purge and flip at once. The broadcast
  // works without the network; it never leaves the browser.
  if (userId) armSignOut(userId);
  // #273 — the browser's own push subscription goes with the session
  // (the server row is removed separately, best-effort). Local and
  // quick; it never blocks the sign-out.
  void releaseLocalPushSubscription();
  await savedClear();
  cachePurge();
  if (userId) outboxPurgeUser(userId);
  keepAuthCookies();
  clearSupabaseSession();
  // End the server session now if it happens to be reachable; the
  // pending flag covers the offline case.
  await flushPendingSignOut(endSession);
}

/** Best-effort local session teardown: supabase-js's own stored session
 *  and every readable auth cookie, so a reload renders signed out. */
function clearSupabaseSession(): void {
  try {
    // supabase-js keeps its session in localStorage under the same
    // sb-*-auth-token names the cookies use; remove both shapes so no
    // client-side call (realtime, passkeys) still "has" a session.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const name = localStorage.key(i);
      if (name && /^sb-.*-auth-token(\.\d+)?$/.test(name)) localStorage.removeItem(name);
    }
    for (const match of document.cookie.matchAll(AUTH_COOKIE)) {
      document.cookie = `${match[1]}=; path=/; max-age=0; samesite=lax`;
    }
  } catch {
    // Storage blocked — the server half owns the truth.
  }
  // Tell the live client too (it re-reads its storage on next use).
  // Scope matters: the DEFAULT is 'global', which would end every
  // device's session — this is the LOCAL sign-out's client half.
  browserClient()
    ?.auth.signOut({ scope: 'local' })
    .catch(() => {});
}
