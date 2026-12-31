// The answer to a consent request, from the press to the end of the tab.
// The route keeps the request; this keeps what became of it.
import { createEffect, createSignal, onCleanup } from 'solid-js';

import type { ConsentPhase } from './ConsentOutcome';

/** Long enough to see the tick, short enough not to wait for it. */
export const SHOW_ALLOWED_MS = 1_100;
/** Still here after this: the callback opened an app, not a page. */
export const STILL_HERE_MS = 1_500;

const key = (request: string) => `orbit-consent:${request}`;

function wasAnswered(request: string): boolean {
  try {
    return sessionStorage.getItem(key(request)) !== null;
  } catch {
    return false;
  }
}

function rememberAnswer(request: string): void {
  try {
    // That it was answered, never the code or where it went.
    sessionStorage.setItem(key(request), '1');
  } catch {
    // No storage: a refresh shows the form again, and the app refuses twice.
  }
}

export function createConsent(options: {
  /** One request: its PKCE challenge, new for every attempt. */
  request: () => string;
  approve: () => Promise<{ redirectTo: string }>;
  /** Injected for tests. */
  go?: (href: string) => void;
}) {
  const [phase, setPhase] = createSignal<ConsentPhase | null>(null);
  const [returnTo, setReturnTo] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (run: () => void, ms: number) => timers.add(setTimeout(run, ms));
  onCleanup(() => timers.forEach(clearTimeout));

  createEffect(
    () => options.request(),
    (request) => {
      if (request && wasAnswered(request)) setPhase('answered');
    },
  );

  const allow = async () => {
    if (phase()) return;
    setPhase('saving');
    setError(null);
    try {
      const { redirectTo } = await options.approve();
      rememberAnswer(options.request());
      setReturnTo(redirectTo);
      setPhase('allowed');
      later(() => {
        (options.go ?? ((href) => window.location.assign(href)))(redirectTo);
        later(() => setPhase('handed-over'), STILL_HERE_MS);
      }, SHOW_ALLOWED_MS);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong');
      setPhase(null);
    }
  };

  const deny = () => {
    if (phase()) return;
    // No code is made, and the callback is not told: its address is the
    // app's own claim, and the app's request runs out by itself.
    rememberAnswer(options.request());
    setPhase('denied');
  };

  return { phase, returnTo, error, allow, deny };
}
