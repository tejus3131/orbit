// The install UX core (docs/product/plans/pwa-seo-brand-plan.md, phase 6
// deliverable 6): capture `beforeinstallprompt` and track the engagement
// signal. This module is deliberately component-free and statically
// imported (the board route's op effect calls `noteEngagementEdit`) —
// the rendered card lives in the lazy `InstallCardView` chunk, so the
// first paint of every route never parses it (perf rule 9).
import { isServer } from '@solidjs/web';

export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export const DISMISS_KEY = 'orbit:install-dismissed';
const EDIT_THRESHOLD = 3;

let captured: InstallPromptEvent | null = null;

if (!isServer) {
  addEventListener('beforeinstallprompt', (event) => {
    // Capture and defer — the browser's own mini-infobar is a worse
    // moment than an engagement-timed in-app affordance.
    event.preventDefault();
    captured = event as InstallPromptEvent;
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

/** Idle prefetch of the card's view chunk — a warm open never waits for
 *  the affordance (perf rule 12, the lazy-panels pattern). */
export function prefetchInstallCardView(): void {
  if (isServer) return;
  const warm = () => {
    void import('./InstallCardView');
  };
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(warm, { timeout: 4000 });
  } else {
    setTimeout(warm, 0);
  }
}
