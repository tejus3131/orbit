// Push setup: registers the service worker, offers the browser
// notification permission once (a small chip — the browser's own prompt
// does the asking), and keeps this browser's push subscription saved.
// With permission granted, notifications reach this machine even when
// Orbit isn't open.
import { Show, createSignal, onSettled } from 'solid-js';

import { getVapidPublicKey, savePushSubscription } from '../lib/push';
import { keyBytes, subscriptionKeyMatches } from '../lib/push-key';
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

  /** Subscribe (or re-confirm the existing subscription) with the server. */
  const syncSubscription = async (registration: ServiceWorkerRegistration) => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const key = await getVapidPublicKey().catch(() => null);
    if (!key) return; // push not configured — in-app only
    try {
      const existing = await registration.pushManager.getSubscription();
      // Key rotation (#225): a subscription minted under the previous
      // VAPID key is unreachable for good — the push service only
      // delivers what the current key signs. Drop the dead subscription
      // and mint a fresh one instead of re-saving its endpoint.
      const reusable =
        !!existing && subscriptionKeyMatches(existing.options.applicationServerKey, key);
      if (existing && !reusable) await existing.unsubscribe().catch(() => {});
      const subscription =
        reusable && existing
          ? existing
          : await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: keyBytes(key),
            });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        // A subscription the server can't store is as dead as a rotated
        // one — surface it, don't quietly keep the old row.
        failed();
        return;
      }
      await savePushSubscription({
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
      });
      setSyncFailed(false);
      store(CLOSED_KEY, false);
    } catch {
      // A silent failure here is the bug this fixes (#225): push would
      // look on while nothing delivers. The notice clears when a later
      // sync succeeds (every app load retries).
      failed();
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
        <div class="fixed bottom-4 left-4 z-[60] flex w-72 flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-3 text-xs shadow-2xl dark:border-neutral-700 dark:bg-neutral-900">
          <p class="flex items-center gap-1.5 font-semibold">
            <Icon name="bell" />
            Stay in the loop
          </p>
          <p class="text-neutral-500 dark:text-neutral-400">
            Turn on notifications — mentions, assignments, and access requests find you even when{' '}
            {appName} is closed.
          </p>
          <div class="flex gap-2">
            <button
              type="button"
              disabled={offline()}
              class="rounded-lg bg-orb-accent px-2.5 py-1.5 font-semibold text-orb-on-accent hover:bg-orb-accent-hover disabled:opacity-50"
              onClick={() => void enable()}
            >
              Turn on
            </button>
            <button
              type="button"
              class="rounded-lg px-2.5 py-1.5 font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 dark:text-neutral-300"
              onClick={notNow}
            >
              Not now
            </button>
          </div>
          <Show when={offline()}>
            <p class="text-neutral-500 dark:text-neutral-400">Needs a connection — offline.</p>
          </Show>
        </div>
      </Show>
      {/* #225 — the chip only exists while permission is undecided; an
      already-granted browser whose renewal failed would otherwise stay
      silent. Same spot, same voice as the chip's notices. */}
      <Show when={syncFailed() && !prompting() && !props.quiet}>
        <div
          role="status"
          class="fixed bottom-4 left-4 z-[60] flex w-72 flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-3 text-xs shadow-2xl dark:border-neutral-700 dark:bg-neutral-900"
        >
          <p class="flex items-center gap-1.5 font-semibold">
            <Icon name="bell" />
            Notifications can’t reach this browser
          </p>
          <p class="text-neutral-500 dark:text-neutral-400">
            <Show
              when={isBrave()}
              fallback={`Your browser allows them, but could not set them up. You still see everything in ${appName}.`}
            >
              Brave blocks them. Open <b class="select-all">brave://settings/privacy</b>, turn on{' '}
              <b>Use Google services for push messaging</b>, and restart Brave.
            </Show>
          </p>
          <div class="flex gap-2">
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
