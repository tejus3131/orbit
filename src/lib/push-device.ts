// Push on this device: what the browser allows, and the subscription it holds.
import { getVapidPublicKey, savePushSubscription, sendTestPush } from './push';
import { keyBytes, subscriptionKeyMatches } from './push-key';

/** `home-screen`: an iPhone or iPad gives push only to an app on the Home Screen. */
export type PushHere = 'on' | 'off' | 'blocked' | 'home-screen' | 'unsupported';

export function pushHere(): PushHere {
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
    const apple =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return apple ? 'home-screen' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' ? 'on' : 'off';
}

/** Subscribe, or confirm the subscription there is, with the server. */
export async function subscribeHere(
  registration: ServiceWorkerRegistration,
): Promise<'on' | 'skipped' | 'failed'> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted')
    return 'skipped';
  const key = await getVapidPublicKey().catch(() => null);
  if (!key) return 'skipped'; // push not configured: in-app only
  try {
    const existing = await registration.pushManager.getSubscription();
    // Key rotation (#225): a subscription minted under the previous VAPID key
    // is unreachable for good, so it is dropped for a new one.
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
    const { endpoint, keys } = subscription.toJSON();
    // One the server cannot store is as dead as a rotated one: say so.
    if (!endpoint || !keys?.p256dh || !keys?.auth) return 'failed';
    await savePushSubscription({ endpoint, p256dh: keys.p256dh, auth: keys.auth });
    return 'on';
  } catch {
    // Silence here is the bug #225 fixed: push would look on and bring nothing.
    return 'failed';
  }
}

/** Renew the subscription, then send a notification to it. */
export async function testHere(): Promise<'sent' | 'quiet' | 'nowhere' | 'failed'> {
  const outcome = await subscribeHere(await navigator.serviceWorker.register('/sw.js'));
  return outcome === 'failed' ? 'failed' : sendTestPush();
}
