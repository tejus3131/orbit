/// <reference lib="webworker" />
/* Orbit service worker — the offline shell + the notification half of
 * the PWA. *
 * Five jobs:
 *  1. `install`: precache this build's hashed assets (cache-first later —
 *     the URL hash is the cache key, so a new build is a new key).
 *  2. `activate`: sweep the caches of all but the last builds, then wait for
 *     the page's go-ahead — this worker NEVER takes control on its own
 *     (no skipWaiting): the page decides when to apply an update, because
 *     the outbox may hold unsynced edits (see lib/sw-update.ts).
 *  3. `fetch`: navigations are network-first with a cached-shell fallback
 *     allowlisted to app routes only — on a hanging network the fetch
 *     carries a 3 s abort budget (#148), so lie-fi answers the shell
 *     instead of waiting forever; hashed assets are cache-first; the
 *     image cache (board card #51) stays stale-while-revalidate.
 *     Responses marked `cache-control: no-store` are never cached.
 *  4. `push` / `notificationclick` / `pushsubscriptionchange`: show what
 *     happened with the sender's picture, and open exactly that. The page
 *     is asked by `orbit-navigate` and answers on the port it gets;
 *     `orbit-resubscribe` asks it to renew the subscription.
 *  5. `message`: the page-driven update protocol — SKIP_WAITING on the
 *     page's explicit request (the page owns the outbox-empty decision:
 *     lib/sw-update.ts's swOutboxChanged applies the waiting update
 *     itself when the last pending edit acks).
 *
 * The update contract lives in src/lib/sw-update.ts (the page half); the
 * cache-name version and the asset manifest are stamped at build time by
 * the Vite plugin (vite.config.ts) — this file is the template they are
 * written into.
 */

// The DOM lib's `self: Window` declaration and the webworker lib's
// `self: WorkerGlobalScope` collide in a global script; the SW scope is
// the worker one. (The file has no imports — this export makes it a
// module so the declaration below wins.)
export {};
declare const self: ServiceWorkerGlobalScope;

// ── build-time stamps (the Vite plugin replaces these tokens) ────────────
const CACHE_VERSION = '__FD_SW_VERSION__';
const PRECACHE_URLS = JSON.parse('__FD_PRECACHE_MANIFEST__') as string[];

// ── caches ───────────────────────────────────────────────────────────────
// Version-scoped: a new build gets a new shell cache; activate deletes
// every cache but the image one and the last builds' shells.
const SHELL_CACHE = `orbit-shell-${CACHE_VERSION}`;
const IMAGE_CACHE = 'orbit-images-v1';
const SHELL_PREFIX = 'orbit-shell-';
/** Earlier builds whose chunks stay: a tab that has not reloaded yet still
 *  asks for them, and the server only has the current build's. */
const KEPT_SHELLS = 2;

/** The cached-shell fallback answers ONLY these navigations. Everything
 *  else (sign-in, auth callbacks, invites, API, MCP) is network-only —
 *  the shell is user-agnostic markup, but serving it for an auth page
 *  would mask a real failure, and authed HTML is never cached.
 *  /connection joins the app routes (#261): the page now has truthful
 *  offline faces — the saved detail, or its own "isn't saved" gate —
 *  so the shell answers better than the static offline page.
 *  Keep in step with src/lib/sw-update.ts's isAppRoute (the page half
 *  uses the same list for its update checks). */
const APP_ROUTE_PREFIXES = [
  '/home',
  '/open',
  '/b/',
  '/c/',
  '/f/',
  '/m/',
  '/w/',
  '/p/',
  '/t/',
  '/u/',
  '/s/',
  '/search',
  '/profile',
  '/connection/',
];
const APP_ROUTE_EXACT = ['/'];

/** The offline last resort — a static document in the precache. */
const OFFLINE_URL = '/offline.html';

/** #148 — the lie-fi navigation budget: an app-route navigation whose
 *  network response has not STARTED within this long is answered with
 *  the precached shell, exactly as an offline navigation — the browser
 *  staying "online" over a dead hop must not hold the app hostage. The
 *  same 3 s the heartbeat's probe (lib/offline-state.ts) and the read
 *  wrapper (lib/offline-query.ts) allow the network, so a hanging
 *  navigation lands on the shell about when the banner calls the
 *  connection degraded. */
const NAVIGATION_BUDGET_MS = 3_000;

// ── install: precache the build ──────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // addAll fails the whole install if one URL misses — the manifest
      // is generated from the build output, so a miss is a build bug we
      // want to see; the old worker keeps serving meanwhile.
      // Deduplicated: addAll rejects a repeated URL, and the manifest
      // already carries the offline page.
      await cache.addAll([...new Set([...PRECACHE_URLS, OFFLINE_URL])]);
      // The offline fallback must answer navigations even when the
      // server rendered it with a redirect or a query — normalize.
      await cache.put(OFFLINE_URL, (await cache.match(OFFLINE_URL))!);
    })(),
  );
});

// ── activate: sweep stale caches, then WAIT ──────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys(); // oldest first
      const kept = names
        .filter((name) => name.startsWith(SHELL_PREFIX) && name !== SHELL_CACHE)
        .slice(-KEPT_SHELLS);
      const expected = [SHELL_CACHE, IMAGE_CACHE, ...kept];
      await Promise.all(
        names.filter((name) => !expected.includes(name)).map((name) => caches.delete(name)),
      );
      // No clients.claim(), no skipWaiting() — the page applies the
      // update at a safe moment (lib/sw-update.ts).
    })(),
  );
});

// ── the page-driven update protocol ──────────────────────────────────────
self.addEventListener('message', (event) => {
  const data = event.data as { type?: string } | undefined;
  if (data?.type === 'orbit-skip-waiting') {
    // The page's explicit apply (outbox empty, or the user chose
    // "Update now"). The reload itself happens on the page's
    // controllerchange handler — once, guarded there.
    self.skipWaiting();
  } else if (data?.type === 'orbit-purge-images') {
    // #114 — a session just ended in a tab. The image cache holds user
    // content (avatars, board card #51); on a shared device none of it
    // may outlive the session — the same rule the page's data cache
    // follows on sign-out (UserMenu, lib/offline-identity.ts). The
    // whole named cache goes; the next image fetch reopens it empty.
    event.waitUntil(caches.delete(IMAGE_CACHE));
  }
});

// ── fetch: the three surfaces ────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }
  const url = new URL(request.url);
  // The connectivity heartbeat's probe (card #147): the network, never a
  // cache — a cached 200 would hide lie-fi, the exact failure the
  // heartbeat exists to catch. The route is no-store (the HTTP cache
  // obeys it); this is the belt for any future fetch strategy here.
  if (url.origin === self.location.origin && url.pathname === '/api/health') {
    event.respondWith(networkOnly(request));
    return;
  }
  // Hashed build assets (JS/CSS under /assets/) are immutable, and the
  // font under /fonts/ is replaced only by a new deploy, which brings a new
  // cache — cache-first. Everything else non-image takes the network.
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/fonts/'))
  ) {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
    return;
  }
  // Images only for the SWR cache — <img> loads everywhere in the app
  // (avatars, icons). Everything else takes the default network path.
  if (request.destination !== 'image') return;
  event.respondWith(staleWhileRevalidateImage(request));
});

/** Network-first for navigations: fresh HTML when online, the cached
 *  shell for app routes when offline, offline.html as the last resort.
 *  Never caches authed HTML — the fallback is the precached shell, and
 *  only for the allowlisted app routes. */
async function handleNavigation(request: Request): Promise<Response> {
  // Network-only paths: auth surfaces, invites, API, MCP. A cached
  // answer here would mask a real failure (or leak a shell where the
  // server must decide).
  const url = new URL(request.url);
  const isAppRoute =
    request.method === 'GET' &&
    url.origin === self.location.origin &&
    (APP_ROUTE_EXACT.includes(url.pathname) ||
      APP_ROUTE_PREFIXES.some((p) => url.pathname.startsWith(p)));
  if (url.origin === self.location.origin) {
    const path = url.pathname;
    if (
      path.startsWith('/auth') ||
      path.startsWith('/welcome') ||
      path.startsWith('/usage-data') ||
      path.startsWith('/invite') ||
      path.startsWith('/api/') ||
      path.startsWith('/mcp') ||
      path.startsWith('/docs') ||
      path.startsWith('/playground') ||
      path.startsWith('/terms') ||
      path.startsWith('/privacy') ||
      path.startsWith('/blog') ||
      path.startsWith('/contact') ||
      path.startsWith('/.well-known')
    ) {
      return networkOnly(request);
    }
  }
  try {
    // Navigation preload is deliberately NOT enabled: with an HTML
    // fallback in play, the preload's parallel request would race the
    // cache answer we can already serve (Workbox's guidance for SWs
    // that can answer navigations themselves).
    //
    // #148: the lie-fi budget rides ONLY app routes. Every other
    // navigation waits on the network exactly as before — sign-in, the
    // auth callbacks, invites and any server-decided page, where a
    // late server answer is still the truth and the shell would mask
    // the real result of a ceremony in flight.
    const response = isAppRoute ? await fetchWithBudget(request) : await fetch(request);
    // Successful HTML navigations are NOT cached (SSR renders per user;
    // the shell fallback is the precached offline document instead).
    return response;
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    if (isAppRoute) {
      // The precached shell: user-agnostic markup; the entity store
      // (IndexedDB) rehydrates the board, the outbox replays edits.
      // The document is stored under its precache URL (/_shell — Cache
      // API keys are exact), so the '/' lookup must use the stored key,
      // not the request path.
      const shell =
        (await cache.match('/_shell')) ??
        (await cache.match(OFFLINE_URL)) ??
        (await cache.match(request));
      if (shell) return shell;
    }
    const offline = await cache.match(OFFLINE_URL);
    if (offline) return offline;
    // Nothing cached at all (first visit, never online): an honest
    // network error — the browser's own offline page.
    throw new Error('offline and no cached shell');
  }
}

/** fetch() with the lie-fi budget (#148): the timer aborts the request
 *  when no response has started, and the rejection flows into the
 *  caller's existing offline fallback — one awaited fetch, so the
 *  answer is applied exactly once and its rejection is the handled one
 *  (never unhandled). The timer clears on settle, so a response that
 *  started in time streams its body undisturbed. */
function fetchWithBudget(request: Request): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NAVIGATION_BUDGET_MS);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

async function networkOnly(request: Request): Promise<Response> {
  try {
    return await fetch(request);
  } catch (error) {
    // For navigations on network-only paths, offline.html is still the
    // honest answer (better than the browser's dinosaur).
    if (request.mode === 'navigate') {
      const cache = await caches.open(SHELL_CACHE);
      const offline = await cache.match(OFFLINE_URL);
      if (offline) return offline;
    }
    throw error;
  }
}

/** While a deploy switches over, a part of the network still has the version
 *  before: it answers 404 for a file that is there a moment later. */
const ASSET_RETRIES_MS = [1_000, 2_000, 4_000];

async function fetchAsset(request: Request): Promise<Response> {
  let response = await fetch(request);
  for (const wait of ASSET_RETRIES_MS) {
    if (response.status !== 404) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    response = await fetch(request, { cache: 'no-store' });
  }
  return response;
}

/** Cache-first for immutable hashed assets. */
async function cacheFirst(request: Request, cacheName: string): Promise<Response> {
  const cache = await caches.open(cacheName);
  // This build first, then the earlier ones kept for tabs still on them.
  const cached = (await cache.match(request)) ?? (await caches.match(request));
  if (cached) return cached;
  const response = await fetchAsset(request);
  if (isCacheable(response)) {
    await cache.put(request, response.clone());
  }
  return response;
}

/** SvelteKit's rule: a `no-store` response must never enter Cache
 *  Storage (it would defeat the header's contract). */
function isCacheable(response: Response): boolean {
  if (!response.ok && response.type !== 'opaque') return false;
  const control = response.headers.get('cache-control') ?? '';
  return !control.includes('no-store');
}

// ── the image cache (board card #51) — carried over unchanged ────────────
//
// The same avatar URL renders in the nav, boards, member lists, chats and
// cursors — without a cache each render re-fetches it. Strategy: cache-first
// with a background refresh (stale-while-revalidate, the same posture as
// the app's data cache, docs/architecture/performance.md):
//
//   * hit  → the cached bytes answer instantly; a fetch refreshes the
//     entry behind it, so an updated picture replaces itself even when
//     its URL didn't change
//   * miss → fetch, cache, respond
//   * an avatar UPLOAD changes the stored URL (a ?v= version param is
//     minted on upload), so a new picture is a new cache key — the old
//     entry ages out in the sweep
//
// Bounded like every cache here (docs/standards/performance-rules.md, rule 11):
// TTL 7 days, at most MAX entries, swept every SWEEP_EVERY puts.
const IMAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const IMAGE_MAX_ENTRIES = 100;
const IMAGE_SWEEP_EVERY = 25;
let image_puts = 0;

/** Store a response with the cache's own recency stamp (Cache API entries
 *  carry no put time; a side header is the cheapest honest one). */
async function cacheImage(cache: Cache, request: Request, response: Response) {
  const headers = new Headers(response.headers);
  headers.set('x-orb-cached-at', String(Date.now()));
  await cache.put(
    request,
    new Response(response.body, {
      headers,
      status: response.status,
      statusText: response.statusText,
    }),
  );
  image_puts++;
  if (image_puts % IMAGE_SWEEP_EVERY === 0) await sweepImages(cache);
}

/** Drop TTL-aged entries and trim the store back to MAX (oldest first). */
async function sweepImages(cache: Cache) {
  const now = Date.now();
  const requests = await cache.keys();
  const entries: { request: Request; cachedAt: number }[] = [];
  for (const request of requests) {
    const hit = await cache.match(request);
    const cachedAt = hit ? Number(hit.headers.get('x-orb-cached-at') || 0) : now;
    if (now - cachedAt > IMAGE_TTL_MS) {
      await cache.delete(request);
    } else {
      entries.push({ request, cachedAt });
    }
  }
  if (entries.length > IMAGE_MAX_ENTRIES) {
    entries.sort((a, b) => a.cachedAt - b.cachedAt);
    for (const victim of entries.slice(0, entries.length - IMAGE_MAX_ENTRIES)) {
      await cache.delete(victim.request);
    }
  }
}

async function staleWhileRevalidateImage(request: Request): Promise<Response> {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    const age = Date.now() - Number(cached.headers.get('x-orb-cached-at') || 0);
    if (age > IMAGE_TTL_MS) {
      // Past its life: answer from cache anyway (never block on the
      // network), but let the refresh below replace it.
      void cache.delete(request);
    }
    // The background refresh — serve first, converge after.
    void fetch(request)
      .then(async (response) => {
        if (response.ok && (response.type === 'basic' || response.type === 'cors')) {
          const stored = response.clone();
          await cacheImage(cache, request, stored);
        }
      })
      .catch(() => {});
    return cached;
  }
  // Miss: fetch, cache the good ones, answer either way. A network
  // failure here is an honest failure for the <img> (it renders its
  // alt/fallback like today) — no catch, the rejection is the answer.
  const response = await fetch(request);
  if (response.ok && (response.type === 'basic' || response.type === 'cors')) {
    const stored = response.clone();
    await cacheImage(cache, request, stored);
  }
  return response;
}

// ── push ─────────────────────────────────────────────────────────────────
type PushPayload = {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  name?: string;
  photo?: string;
  unread?: number;
  always?: boolean;
};
const MARK = '/icons/icon-192.png?v=2';
/** The hues of `--orb-tag-1` to `8`, picked as ui/Avatar.tsx picks them. This
 *  file is sent as it stands and can import nothing. */
const FACE_HUES = [25, 80, 145, 195, 250, 300, 340, 60];

/** Who it is from, as a round picture: their photo, else their initials on the
 *  colour the app gives them. An iPhone shows the app's own icon whatever is
 *  asked for. */
async function faceOf(payload: PushPayload): Promise<string> {
  if (!payload.name || typeof OffscreenCanvas === 'undefined') return MARK;
  try {
    const size = 192;
    const canvas = new OffscreenCanvas(size, size);
    const draw = canvas.getContext('2d');
    if (!draw) return MARK;
    draw.beginPath();
    draw.arc(size / 2, size / 2, size / 2, 0, 2 * Math.PI);
    draw.clip();
    const photo = payload.photo
      ? await fetch(payload.photo, {
          signal: AbortSignal.timeout(3000),
          referrerPolicy: 'no-referrer',
        })
          .then(async (answer) => (answer.ok ? createImageBitmap(await answer.blob()) : null))
          .catch(() => null)
      : null;
    if (photo) {
      const scale = size / Math.min(photo.width, photo.height);
      const [w, h] = [photo.width * scale, photo.height * scale];
      draw.drawImage(photo, (size - w) / 2, (size - h) / 2, w, h);
    } else {
      const sum = [...payload.name].reduce((all, char) => all + (char.codePointAt(0) ?? 0), 0);
      draw.fillStyle = `oklch(0.9 0.06 ${FACE_HUES[sum % 8]})`;
      draw.fillRect(0, 0, size, size);
      draw.fillStyle = '#1c1b22';
      draw.font = '600 76px system-ui, sans-serif';
      draw.textAlign = 'center';
      draw.textBaseline = 'middle';
      const words = payload.name.trim().split(/\s+/);
      const letters = (words[0]?.[0] ?? '?') + (words.length > 1 ? words.at(-1)![0] : '');
      draw.fillText(letters.toUpperCase(), size / 2, size / 2 + 4);
    }
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return `data:image/png;base64,${btoa(text)}`;
  } catch {
    return MARK;
  }
}

/** Orbit in front of the person says it itself. Safari takes the permission
 *  away from a site that shows nothing for a push, so there it always shows. */
async function saidInOrbit(): Promise<boolean> {
  const agent = navigator.userAgent;
  if (/Safari\//.test(agent) && !/Chrom(e|ium)\//.test(agent)) return false;
  const windows = await self.clients.matchAll({ type: 'window' });
  return windows.some((client) => client.focused && client.visibilityState === 'visible');
}

async function showPush(payload: PushPayload): Promise<void> {
  if (typeof payload.unread === 'number')
    await navigator.setAppBadge?.(payload.unread).catch(() => {});
  if (!payload.always && (await saidInOrbit())) return;
  await self.registration.showNotification(payload.title || 'Orbit', {
    body: payload.body || '',
    tag: payload.tag || 'orbit',
    // The second message of a talk takes the first one's place, and must make
    // itself heard as the first did.
    renotify: true,
    icon: await faceOf(payload),
    badge: MARK,
    data: { url: payload.url || '/home' },
  } as NotificationOptions);
}

self.addEventListener('push', (event) => {
  let payload: PushPayload = {};
  try {
    payload = event.data ? (event.data.json() as PushPayload) : {};
  } catch {
    payload = {};
  }
  event.waitUntil(showPush(payload));
});

/** Ask an open Orbit to go there, and wait for its word. A page that is still
 *  starting, asleep, or not signed in does not answer. */
function goneTo(client: WindowClient, url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve(true);
    setTimeout(() => resolve(false), 1200);
    client.postMessage({ type: 'orbit-navigate', url }, [channel.port2]);
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/home';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // The one the person looked at last comes first.
      const client = windows.find((one) => one.visibilityState === 'visible') ?? windows[0];
      // The page cannot be told why it opened, so its address says it.
      const from = new URL(url, self.location.origin);
      from.searchParams.set('utm_source', 'push');
      if (client) {
        const shown = await client.focus().catch(() => client);
        if (await goneTo(shown, url)) return;
        // Only a page this worker looks after can be sent elsewhere.
        if (await shown.navigate(from.href).catch(() => null)) return;
      }
      await self.clients.openWindow(from.href);
    })(),
  );
});

// The push endpoint rotated (browser policy) — ask a live tab to
// re-subscribe and re-save the endpoint.
self.addEventListener('pushsubscriptionchange', () => {
  void self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    for (const client of windows) client.postMessage({ type: 'orbit-resubscribe' });
  });
});
