// The browser-push client half: the public VAPID key for subscribing, and
// saving the subscription this browser mints. The server half lives in
// src/server/push.ts — together they make notifications arrive even when
// the tab is closed.
import { env } from 'virtual:solid-env/server';

import { createSupabaseRequestClient } from '../server/supabase';
import { requireUser } from './require-user';

/** The VAPID public key (base64url) — null when push isn't configured. */
export async function getVapidPublicKey(): Promise<string | null> {
  'use server';
  return env.VAPID_PUBLIC_KEY ?? null;
}

/** Persist (or refresh) this browser's push subscription for the signed-in
 *  user. Idempotent on the endpoint. */
export async function savePushSubscription(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return false;
  if (!input.endpoint || !input.p256dh || !input.auth) return false;
  // An RPC, not an upsert: the endpoint may still belong to the account
  // that last signed in on this browser, and RLS hides that row (0087).
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: input.endpoint,
    p_p256dh: input.p256dh,
    p_auth: input.auth,
  });
  if (error) throw new Error(error.message);
  return true;
}
