// Push setup: registers the service worker, offers the browser
// notification permission once (a small chip — the browser's own prompt
// does the asking), and keeps this browser's push subscription saved.
// With permission granted, notifications reach this machine even when
// Orbit isn't open.
import { Show, createSignal, onSettled } from 'solid-js';

import { appName } from '../lib/brand';
import { wireSwUpdates } from '../lib/sw-update';
import { trackingNoticeOpen } from '../lib/tracking-choice';
import { useOffline } from '../lib/use-offline';
import { Button } from './ui/Button';
import { Icon } from './ui/Icon';

const PROMPT_KEY = 'orbit:push-prompt';
/** The notice about failing push was closed here. Forgotten once push works,
 *  so that a new failure is told again. */
const CLOSED_KEY = 'orbit:push-notice-closed';

const stored = (key: string): boolean => {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false; // blocked storage
  }
};
const store = (key: string, on: boolean): void => {
  try {
    if (on) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    // blocked storage
  }
};

/** Brave allows notifications and still refuses to deliver them, until a
 *  setting of its own is on. Only the browser itself can say it is Brave. */
const isBrave = () => typeof navigator !== 'undefined' && 'brave' in navigator;

export function PushSetup(props: {
  /** Keep the cards away: this page has one question of its own. */
  quiet?: boolean;
}) {
  // #255 — subscribing saves through the server: offline the chip's
  // Turn on waits (disabled, with the why), Not now stays available.
  const offline = useOffline();
  const [prompting, setPrompting] = createSignal(false);
  // #225 — honest failure: the renewal path above must not look alive
  // when it broke. A failed sync (fresh subscribe or the server save)
  // shows the notice until a later sync succeeds, or the person closes it.
  const [syncFailed, setSyncFailed] = createSignal(false);
  const [retrying, setRetrying] = createSignal(false);
  const failed = () => {
    if (!stored(CLOSED_KEY)) setSyncFailed(true);
  };

  const syncSubscription = async (registration: ServiceWorkerRegistration) => {
    // Only who turned notifications on needs this file.
    const device = await import('../lib/push-device').catch(() => null);
    if (!device) return; // no connection: the next start tries again
    const outcome = await device.subscribeHere(registration);
    if (outcome === 'failed') failed();
    if (outcome === 'on') {
      setSyncFailed(false);
      store(CLOSED_KEY, false);
    }
  };

  const retry = async () => {
    setRetrying(true);
    const registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
    if (registration) await syncSubscription(registration);
    setRetrying(false);
  };
  const close = () => {
    store(CLOSED_KEY, true);
    setSyncFailed(false);
  };

  const enable = async () => {
    setPrompting(false);
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        const registration = await navigator.serviceWorker.register('/sw.js');
        await syncSubscription(registration);
      }
    } catch {
      // best effort — the chip returns on the next load if still 'default'
    }
  };

  const notNow = () => {
    store(PROMPT_KEY, true);
    setPrompting(false);
  };

  onSettled(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    // The update lifecycle (waiting worker → chip → guarded reload) wires
    // once per app load, alongside the registration this component owns.
    wireSwUpdates();
    // The worker reports endpoint rotation — re-subscribe and re-save.
    // Registered synchronously so onSettled can own the cleanup (the
    // async registration below can't use onCleanup).
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string };
      if (data?.type === 'orbit-resubscribe') {
        void navigator.serviceWorker
          .getRegistration()
          .then((registration) => (registration ? syncSubscription(registration) : undefined))
          .catch(() => {});
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    void (async () => {
      try {
        const registration = await navigator.serviceWorker.register('/sw.js');
        if (typeof Notification !== 'undefined') {
          if (Notification.permission === 'granted') {
            await syncSubscription(registration);
          } else if (Notification.permission === 'default' && !stored(PROMPT_KEY)) {
            setPrompting(true);
          }
        }
      } catch {
        // registration failures never break the app
      }
    })();
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  });

  return (
    <>
      <Show when={prompting() && !trackingNoticeOpen() && !props.quiet}>
        <div class="fixed bottom-orb-4 left-orb-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-orb-2 rounded-orb-md border border-orb-line bg-orb-surface-2 p-orb-4 text-orb-md text-orb-text shadow-orb-2">
          <p class="flex items-center gap-orb-2 font-semibold">
            <Icon name="bell" />
            Stay in the loop
          </p>
          <p class="text-orb-text-2">
            Turn on notifications — messages, mentions and assignments find you even when {appName}{' '}
            is closed.
          </p>
          <div class="mt-orb-1 flex gap-orb-2">
            <Button size="sm" disabled={offline()} onClick={() => void enable()}>
              Turn on
            </Button>
            <Button size="sm" variant="ghost" onClick={notNow}>
              Not now
            </Button>
          </div>
          <Show when={offline()}>
            <p class="text-orb-text-2">Needs a connection — offline.</p>
          </Show>
        </div>
      </Show>
      {/* #225 — the chip only exists while permission is undecided; an
      already-granted browser whose renewal failed would otherwise stay
      silent. Same spot, same voice as the chip's notices. */}
      <Show when={syncFailed() && !prompting() && !props.quiet}>
        <div
          role="status"
          class="fixed bottom-orb-4 left-orb-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-orb-2 rounded-orb-md border border-orb-line bg-orb-surface-2 p-orb-4 text-orb-md text-orb-text shadow-orb-2"
        >
          <p class="flex items-center gap-orb-2 font-semibold">
            <Icon name="bell" />
            Notifications can’t reach this browser
          </p>
          <p class="text-orb-text-2">
            <Show
              when={isBrave()}
              fallback={`Your browser allows them, but could not set them up. You still see everything in ${appName}.`}
            >
              Brave blocks them. Open <b class="select-all">brave://settings/privacy</b>, turn on{' '}
              <b>Use Google services for push messaging</b>, and restart Brave.
            </Show>
          </p>
          <div class="mt-orb-1 flex gap-orb-2">
            <Button size="sm" disabled={offline() || retrying()} onClick={() => void retry()}>
              Try again
            </Button>
            <Button size="sm" variant="ghost" onClick={close}>
              Close
            </Button>
          </div>
        </div>
      </Show>
    </>
  );
}
