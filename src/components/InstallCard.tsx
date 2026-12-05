// The install UX core (docs/product/plans/pwa-seo-brand-plan.md, phase 6
// deliverable 6): capture `beforeinstallprompt` and track the engagement
// signal. This module is deliberately component-free and statically
// imported (the board route's op effect calls `noteEngagementEdit`) —
// the rendered card lives in the lazy `InstallCardView` chunk, so the
// first paint of every route never parses it (perf rule 9).
import { isServer } from '@solidjs/web';
import { createSignal, onCleanup, type Accessor } from 'solid-js';

export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export const DISMISS_KEY = 'orbit:install-dismissed';
const EDIT_THRESHOLD = 3;

let captured: InstallPromptEvent | null = null;

// Re-check hooks for the mount gate below: the gate's truth depends on
// exactly two module events — the browser offering an install prompt,
// and an engagement edit crossing the threshold.
const captureListeners = new Set<() => void>();

if (!isServer) {
  addEventListener('beforeinstallprompt', (event) => {
    // Capture and defer — the browser's own mini-infobar is a worse
    // moment than an engagement-timed in-app affordance.
    event.preventDefault();
    captured = event as InstallPromptEvent;
    for (const listener of captureListeners) listener();
  });
}

function editCount(): number {
  try {
    return Number(sessionStorage.getItem('orbit:edit-count') ?? 0);
  } catch {
    return 0;
  }
}

const engagementListeners = new Set<() => void>();

/** The board route's mutation paths call this — the engagement signal
 *  (a user who edits is a user who benefits from installing). */
export function noteEngagementEdit(): void {
  try {
    sessionStorage.setItem('orbit:edit-count', String(editCount() + 1));
  } catch {
    // blocked storage — the affordance just never arms
  }
  for (const listener of engagementListeners) listener();
}

export function addEngagementListener(listener: () => void): () => void {
  engagementListeners.add(listener);
  return () => {
    engagementListeners.delete(listener);
  };
}

function dismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function installAvailable(): boolean {
  return captured !== null && !dismissed() && editCount() >= EDIT_THRESHOLD;
}

/** The deferred prompt event, consumed by the card's Install button —
 *  the browser allows `prompt()` exactly once per capture. */
export function takeCapturedPrompt(): InstallPromptEvent | null {
  const event = captured;
  captured = null;
  return event;
}

/** iOS Safari fires no `beforeinstallprompt` — the manual instructions
 *  the card renders ARE the affordance there. */
export function isIosBrowser(): boolean {
  return !isServer && /iPad|iPhone|iPod/.test(navigator.userAgent);
}

/** When the card's lazy chunk may load: only when the card can actually
 *  render something (an armed install affordance, or iOS instructions).
 *  An unconditional mount loads the chunk on EVERY route — and on a
 *  cold boot its resolution lands in a write that can flush outside any
 *  transaction, racing a route transition's own DOM flush (the sign-in
 *  redirect's `?sent=1` swap crashed here: insertBefore against a
 *  region the transition had already detached) and firing a network
 *  request mid-Lighthouse-measurement. Gating the mount keeps the chunk
 *  off public-page visits entirely; the gate flips on the same module
 *  events the card re-checks itself (the prompt capture, an engagement
 *  edit), so an armed affordance still appears exactly as before. */
export function createInstallCardGate(): Accessor<boolean> {
  if (isServer) return () => false;
  const [open, setOpen] = createSignal(installAvailable() || isIosBrowser());
  const recheck = () => setOpen(installAvailable() || isIosBrowser());
  captureListeners.add(recheck);
  engagementListeners.add(recheck);
  onCleanup(() => {
    captureListeners.delete(recheck);
    engagementListeners.delete(recheck);
  });
  return open;
}
