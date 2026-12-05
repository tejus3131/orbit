// The client half of push sign-out (#273): naming and dropping THIS
// browser's service-worker push subscription. The server row's removal
// is `removePushSubscription` (lib/push.ts) — what lives here is what
// only the browser can do. Everything is best-effort by design: a
// browser without a service worker, or an API that throws, simply has
// nothing to release.
import { isServer } from '@solidjs/web';

/** This browser's push endpoint, if it holds a subscription — the value
 *  the sign-out forms carry so the server action can delete the row. */
export async function currentPushEndpoint(): Promise<string> {
  if (isServer || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return '';
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    return subscription?.endpoint ?? '';
  } catch {
    return '';
  }
}

/** Unsubscribe this browser's push subscription, so it stops holding it
 *  the moment the session ends (the server row is removed separately).
 *  Never throws. */
export async function releaseLocalPushSubscription(): Promise<void> {
  if (isServer || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) await subscription.unsubscribe();
  } catch {
    // Best-effort by design.
  }
}
