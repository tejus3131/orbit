// The session's end, made felt browser-wide (#114). One tab signing out
// already cleared the shared truth — the auth cookies are per-origin, so
// every sibling tab's next read would have answered "no session" — but
// the sibling still held the signed-in surface in memory until that
// next read happened, which could be never (a parked tab on a quiet
// board: its live stream may not refuse for up to an access token's
// hour). This module is the push that makes the moment arrive at once.
//
// The ordering is the whole trick: an explicit sign-out ARMS at submit
// (`armSignOut` — both menu paths, online and offline) and the message
// goes out only when the signing-out tab's own session read has flipped
// (`broadcastSessionEnded`, called by App's user-id effect) — i.e. after
// the sign-out POST landed and the shared cookies are truly gone. A
// sibling that re-reads on the message therefore cannot race the
// still-alive cookies and be told "still signed in".
//
//   * explicit (armed) — siblings purge their local copy of the ended
//     session's data (ADR-0022 pt 6: purge on sign-out) and land on the
//     signed-out home; the service worker's image cache (avatars, board
//     card #51) is dropped with it so no cached bytes outlive the
//     session on a shared device.
//   * any other end (expiry, a revoke noticed on a read) — siblings
//     flip their chrome at once but keep local data (ADR-0022: kept on
//     a mere expiry — offline reloads paint from it); #251's machinery
//     carries each page the rest of the way when its stream refuses.
//
// Everything here is best-effort by design: a browser without
// BroadcastChannel (or a page the SW never controlled) simply keeps the
// pre-#114 behavior — siblings learn on their next read.
import { isServer } from '@solidjs/web';

/** The channel every Orbit tab in this browser listens on. */
const CHANNEL = 'orbit-session';

/** The one message: which user's session ended, and whether they signed
 *  out (purge) or the session merely ended (keep local data). */
export type SessionEndedMessage = { type: 'session-ended'; userId: string; explicit: boolean };

/** The SW message that drops the image cache (src/sw.ts handles it). */
const PURGE_IMAGES = 'orbit-purge-images';

/** This tab's armed explicit sign-out: set at submit, consumed by the
 *  session-read flip that confirms it. If the POST dies the arm stays —
 *  the next flip of that same user still speaks the stronger truth,
 *  which is the message the failed sign-out intended to send anyway. */
let armedSignOut: string | null = null;

/** #114 — true from the moment this tab hears an explicit
 *  session-ended broadcast until its next session read flips to a
 *  user: the flip the tab is about to observe lands on the signed-out
 *  home, so a guarded route's sign-in bounce (the board route's
 *  expired-session redirect) must yield to it. Cleared when a new
 *  session begins — while signed out no guarded route can fire (there
 *  is no session left to expire), so the flag cannot outlive its
 *  moment. */
let homeLanding = false;

/** True while an explicit session end is landing this tab on home. */
export function homeLandingPending(): boolean {
  return homeLanding;
}

/** A new session began — the home landing, if any, has happened. */
export function homeLandingSettled(): void {
  homeLanding = false;
}

let channel: BroadcastChannel | null = null;

function bus(): BroadcastChannel | null {
  if (isServer || typeof BroadcastChannel === 'undefined') return null;
  channel ??= new BroadcastChannel(CHANNEL);
  return channel;
}

function post(message: SessionEndedMessage): void {
  try {
    bus()?.postMessage(message);
  } catch {
    // A closed channel or a cloning failure — siblings fall back to
    // learning on their next read, the pre-#114 behavior.
  }
}

/** Arm this tab's explicit sign-out for `userId` (the menu's online
 *  submit, or the offline path through signOutLocally): the strong
 *  broadcast goes out when the session read confirms the end — never
 *  before, so no sibling's re-read can race still-live cookies. The
 *  service worker's image cache drops right away: the bytes are not
 *  session-truth, and the sign-out asked for them gone. Never throws. */
export function armSignOut(userId: string): void {
  if (!userId) return;
  armedSignOut = userId;
  purgeCachedImages();
}

/** Tell every sibling tab that `userId`'s session has ended — App's
 *  user-id effect calls this as its own read flips. An armed sign-out
 *  speaks the stronger truth (explicit: purge) exactly once; any other
 *  end speaks the weaker one (flip the chrome, keep local data). */
export function broadcastSessionEnded(userId: string): void {
  if (!userId) return;
  const explicit = armedSignOut === userId;
  if (explicit) armedSignOut = null;
  post({ type: 'session-ended', userId, explicit });
}

/** Test-only: forget an armed sign-out between suites (the arm is
 *  per-tab lifetime by design; tests reset it). */
export function __testReset(): void {
  armedSignOut = null;
  homeLanding = false;
}

/** The sibling's ear. `handler` runs with the ended user's id and
 *  whether the end was an explicit sign-out. Returns the dispose;
 *  server and unsupported browsers get a no-op ear. */
export function onSessionEnded(handler: (ended: SessionEndedMessage) => void): () => void {
  const open = bus();
  if (!open) return () => {};
  const listen = (event: MessageEvent) => {
    const data = event.data as SessionEndedMessage | undefined;
    if (
      data?.type === 'session-ended' &&
      typeof data.userId === 'string' &&
      typeof data.explicit === 'boolean'
    ) {
      // #114 — the explicit end this tab just heard lands it on home;
      // the board route's sign-in bounce reads this to yield.
      if (data.explicit) homeLanding = true;
      handler(data);
    }
  };
  open.addEventListener('message', listen);
  return () => open.removeEventListener('message', listen);
}

/** Ask the service worker to drop the image cache. The SW owns that
 *  cache (no tab can reach it), so the request rides the same `orbit-*`
 *  message protocol the update flow uses (lib/sw-update.ts). A page the
 *  SW never controlled has no cached images to drop. */
function purgeCachedImages(): void {
  if (isServer) return;
  try {
    void navigator.serviceWorker?.ready
      .then((registration) => {
        registration.active?.postMessage({ type: PURGE_IMAGES });
      })
      .catch(() => {});
  } catch {
    // Best-effort by design.
  }
}
