// The push subscription's VAPID key check (#225): a subscription only
// delivers while the server still signs with the key it was minted
// under — rotate the key and every existing subscription goes deaf, so
// the browser must compare and re-subscribe. Pure byte helpers, no
// environment imports: the unit tests stay light.
//
// Used by PushSetup.tsx (the browser half); the server half lives in
// src/server/push.ts.

/** applicationServerKey: the VAPID public key (base64url) as bytes. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(base64 + padding);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** True when the subscription's applicationServerKey is the current
 *  VAPID public key. A mismatch means the key was rotated after the
 *  subscription was minted: the push service will no longer deliver to
 *  it, so the caller must unsubscribe and subscribe fresh. A missing
 *  key is a mismatch — the safe answer is to re-subscribe. */
export function subscriptionKeyMatches(
  subscriptionKey: ArrayBuffer | Uint8Array | null | undefined,
  publicKey: string,
): boolean {
  if (subscriptionKey == null) return false;
  const current = keyBytes(publicKey);
  const existing =
    subscriptionKey instanceof Uint8Array ? subscriptionKey : new Uint8Array(subscriptionKey);
  if (existing.length !== current.length) return false;
  for (let i = 0; i < current.length; i++) {
    if (existing[i] !== current[i]) return false;
  }
  return true;
}
