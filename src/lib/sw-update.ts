// The page half of the outbox-aware service-worker update flow (the SW
// half is src/sw.ts's message handler). The contract:
//
//   * A new worker installs and WAITS — the SW never calls skipWaiting on
//     its own, because taking over mid-session can break lazily-loaded
//     chunks while the outbox holds unsynced edits.
//   * The page learns a waiting worker exists (updatefound on the
//     registration) and exposes it through `updateState` — the "Update
//     ready" chip reads it.
//   * APPLY rules: by itself, at a moment nobody notices — on the next
//     client navigation, or once the tab has been hidden for a moment —
//     and only on an app route with an empty outbox and no form or dialog
//     in use (`safeToReload`). A page that already shows an error applies
//     it at once. "Update now" skips the wait. Applying =
//     `orbit-skip-waiting` message → the new worker activates →
//     `controllerchange` fires → ONE guarded reload.
//   * One worker governs every tab, so one tab applying changes them all.
//     Only the tab that asked reloads there and then; the others are
//     `stale` and reload at their own next safe moment (sw.ts keeps the
//     previous builds' chunks, so they keep working meanwhile).
//   * A page that was loaded from the new build has nothing to reload: it
//     hands over to the new worker without a prompt.
//   * The reload is guarded by the applied version in sessionStorage, so
//     it cannot loop.
//
// SPA navigations never trigger the browser's SW update check (only full
// page loads do), so `registration.update()` also runs on client-side
// navigation — the router's path is the trigger.
import { isServer } from '@solidjs/web';

import { isShellDocument } from './offline-query';

export type SwUpdateState = {
  /** A new version is installed and waiting to take over. */
  waiting: boolean;
};

type Listener = (state: SwUpdateState) => void;

const listeners = new Set<Listener>();
let state: SwUpdateState = { waiting: false };

function setState(next: SwUpdateState): void {
  state = next;
  for (const listener of listeners) listener(state);
}

/** Reactive-ish read for the chip (a Solid signal wraps this in the UI). */
export function swUpdateState(): SwUpdateState {
  return state;
}

export function onSwUpdate(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The app-route allowlist — the same list the SW's navigation fallback
 *  uses (src/sw.ts). Client-side navigations to these routes trigger a
 *  registration.update() check; other paths don't need one. */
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

export function isAppRoute(path: string): boolean {
  return APP_ROUTE_EXACT.includes(path) || APP_ROUTE_PREFIXES.some((p) => path.startsWith(p));
}

// ── the applied-version guard (one reload per version, per tab) ──────────
const APPLIED_KEY = 'orbit:sw-applied-version';

/** The SW version this tab has already reloaded for. Null = none yet. */
function appliedVersion(): string | null {
  try {
    return sessionStorage.getItem(APPLIED_KEY);
  } catch {
    return null;
  }
}

function markApplied(version: string): void {
  try {
    sessionStorage.setItem(APPLIED_KEY, version);
  } catch {
    // blocked storage — the guard degrades to "reload once per tab"
    onceGuard = true;
  }
}

let onceGuard = false;

// ── wiring ───────────────────────────────────────────────────────────────

let wired = false;

/** How often an open tab asks for a newer worker (card #296). A deploy
 *  that retires server entry points an old bundle still calls (the v1
 *  live producers) must reach tabs that never navigate: the browser's
 *  own update check only runs on navigation, so an idle tab would sit on
 *  the old bundle indefinitely. */
export const UPDATE_POLL_MS = 5 * 60_000;

let ensured: Promise<ServiceWorkerRegistration | null> | null = null;

/** #254 — register the worker on EVERY app load, signed in or not.
 *  PushSetup (the push-facing registrar) is session-gated, so without
 *  this a never-signed-in visit never gets a worker and an offline
 *  reload lands on the browser's own error page instead of the
 *  session-neutral shell → offline status face. Best-effort and
 *  idempotent; PushSetup's own register() resolves to the same
 *  registration. */
export function ensureServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (isServer || !('serviceWorker' in navigator)) return Promise.resolve(null);
  // Wire after registering: the lifecycle listeners need a registration
  // to attach to, and wiring happens only once.
  ensured ??= navigator.serviceWorker.register('/sw.js').then(
    (registration) => {
      wireSwUpdates();
      return registration;
    },
    () => null,
  );
  return ensured;
}

/** Wire the update lifecycle. Called once per app load (PushSetup's
 *  settle — it already owns the registration). Idempotent. */
export function wireSwUpdates(): void {
  if (isServer || wired || !('serviceWorker' in navigator)) return;
  wired = true;

  // The poll: a periodic and on-focus registration.update(). A newer
  // worker then installs and waits, and the apply rules above take it
  // from there.
  setInterval(checkForUpdate, UPDATE_POLL_MS);
  document.addEventListener('visibilitychange', () => {
    clearTimeout(hiddenTimer);
    if (document.visibilityState === 'visible') checkForUpdate();
    else hiddenTimer = setTimeout(applyIfSafe, HIDDEN_APPLY_MS);
  });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    void (async () => {
      const version = await deployedVersion();
      // Loaded from the build that just took over: nothing to reload.
      if (version && version === pageVersion) {
        stale = false;
        setState({ waiting: false });
        return;
      }
      stale = true;
      if (requested) reloadOnce(version);
      else setState({ waiting: true });
    })();
  });

  void (async () => {
    // The offline shell can be an older build than the server's, so it
    // never counts as the new one.
    if (!isShellDocument()) pageVersion = await deployedVersion();
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return;
    // A worker may ALREADY be waiting (installed while the tab was
    // closed, or the chip was never shown).
    if (registration.waiting && navigator.serviceWorker.controller) await updateWaiting();
    const follow = (installing: ServiceWorker | null): void => {
      installing?.addEventListener('statechange', () => {
        // `controller` non-null: this page is governed by an older
        // worker, so the install is an UPDATE (not the first install).
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          void updateWaiting();
        }
      });
    };
    // The install may have begun while the version was being read.
    follow(registration.installing);
    registration.addEventListener('updatefound', () => follow(registration.installing));
  })();
}

/** A newer worker is installed behind this page. */
async function updateWaiting(): Promise<void> {
  if (pageVersion && pageVersion === (await deployedVersion())) {
    // This page is already the new build: let its worker take over.
    postSkipWaiting();
    return;
  }
  setState({ waiting: true });
  if (pageFailed) applyIfSafe();
}

// ── the safe moment ──────────────────────────────────────────────────────

/** How long a tab stays hidden before an update applies behind it: a
 *  quick switch away and back never meets a reload. */
export const HIDDEN_APPLY_MS = 10_000;

let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
/** The build this page was loaded from; null when it could not be read. */
let pageVersion: string | null = null;
/** The new worker is in charge but this page still runs the old build. */
let stale = false;
/** This tab asked for the update, so it reloads when the worker changes. */
let requested = false;
/** An error face is on screen: there is nothing left to interrupt. */
let pageFailed = false;
let pending = 0;

async function deployedVersion(): Promise<string | null> {
  try {
    const answer = await fetch('/sw-version.txt', { cache: 'no-store' });
    return answer.ok ? (await answer.text()).trim() || null : null;
  } catch {
    return null;
  }
}

function checkForUpdate(): void {
  void navigator.serviceWorker.getRegistration().then((registration) => {
    void registration?.update().catch(() => {
      // best-effort — the next tick or navigation checks again
    });
  });
}

const TEXT_FIELD =
  'textarea, [contenteditable=""], [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="hidden"])';

/** A form, an open dialog or an editor a reload would throw away. */
function somethingOpen(): boolean {
  if (document.querySelector('dialog[open]')) return true;
  if (document.activeElement?.matches(`select, ${TEXT_FIELD}`)) return true;
  return [...document.querySelectorAll(TEXT_FIELD)].some((field) =>
    'value' in field ? field.value !== '' : field.textContent?.trim() !== '',
  );
}

/** Sign-in, consent and invite pages are not app routes, so a ceremony in
 *  flight is never reloaded. */
function safeToReload(): boolean {
  return pending === 0 && isAppRoute(location.pathname) && !somethingOpen();
}

function applyIfSafe(): void {
  if (state.waiting && safeToReload()) applySwUpdate();
}

function reloadOnce(version: string | null): void {
  if (onceGuard || (version && appliedVersion() === version)) return;
  if (version) markApplied(version);
  onceGuard = true;
  location.reload();
}

/**
 * An error face is showing (the route and app boundaries call this). When
 * the page is an old build, the update is the likeliest cure: look for one
 * now, and apply it as soon as it is ready.
 */
export function swPageFailed(): void {
  if (isServer || !('serviceWorker' in navigator)) return;
  pageFailed = true;
  if (state.waiting) applyIfSafe();
  else checkForUpdate();
}

/**
 * A lazy chunk that does not load on a working connection belongs to a
 * build the server no longer has. Reload once onto the current one.
 */
export function watchMissingChunks(): () => void {
  if (isServer) return () => {};
  const onMissing = (): void => {
    void deployedVersion().then((version) => {
      // No answer: this is the network's failure, and its page says so.
      if (!version || version === pageVersion) return;
      if (pending === 0 && !somethingOpen()) reloadOnce(version);
      else {
        stale = true;
        setState({ waiting: true });
      }
    });
  };
  addEventListener('vite:preloadError', onMissing);
  return () => removeEventListener('vite:preloadError', onMissing);
}

/**
 * Apply the waiting update NOW: message the worker to skipWaiting; the
 * controllerchange handler above reloads once. A page another tab already
 * moved to the new worker only has to reload.
 */
export function applySwUpdate(): void {
  if (isServer || !('serviceWorker' in navigator)) return;
  if (stale) {
    void deployedVersion().then(reloadOnce);
    return;
  }
  requested = true;
  postSkipWaiting();
}

function postSkipWaiting(): void {
  void navigator.serviceWorker.getRegistration().then((registration) => {
    registration?.waiting?.postMessage({ type: 'orbit-skip-waiting' });
  });
}

/**
 * The outbox hook: the sync engine calls this whenever its pending-op
 * count changes. A tab hidden with edits in flight applies the update when
 * the last one is acked; a visible one waits for its next navigation.
 */
export function swOutboxChanged(pendingCount: number): void {
  pending = pendingCount;
  if (pendingCount === 0 && !isServer && document.visibilityState === 'hidden') applyIfSafe();
}

/**
 * Client-side navigation hook, called by the router on every path change:
 * the moment to apply a waiting update, and to ask for a newer one (SPA
 * route changes never trigger the browser's own check).
 */
export function swNavigated(path: string): void {
  if (isServer || !isAppRoute(path) || !('serviceWorker' in navigator)) return;
  pageFailed = false;
  applyIfSafe();
  checkForUpdate();
}
