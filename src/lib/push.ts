// The browser-push client half: the public VAPID key for subscribing, and
// saving the subscription this browser mints. The server half lives in
// src/server/push.ts — together they make notifications arrive even when
// the tab is closed.
import { env } from 'virtual:solid-env/server';

import { pushToUsers } from '../server/push';
import { createSupabaseRequestClient } from '../server/supabase';
import { requireUser } from './require-user';
import { orbitFromPostgrest } from './errors/catalogue';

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
  // The catalogue raise (0097) carries its own text ("incomplete push
  // subscription"); anything else stays generic.
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not save that push subscription');
  return true;
}

/** A notification to my own devices, to see that it arrives. */
export async function sendTestPush(): Promise<'sent' | 'quiet' | 'nowhere'> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return 'nowhere';
  const { data } = await supabase
    .from('accounts')
    .select('display_name, avatar_url')
    .eq('id', user.id)
    .maybeSingle();
  return pushToUsers([user.id], {
    title: 'It works',
    body: 'This is how Orbit reaches you when it is closed.',
    url: '/home/notifications',
    tag: 'test',
    name: data?.display_name || 'You',
    ...(data?.avatar_url?.startsWith('https://') ? { photo: data.avatar_url } : {}),
    always: true,
  });
}

/** How long the removal may take before sign-out stops waiting for it. */
const REMOVAL_TIMEOUT_MS = 3_000;

/** Remove ONE push-subscription row by endpoint — the sign-out half of
 *  savePushSubscription (#273). The sign-out actions call this BEFORE the
 *  session ends, while it can still name the row; the sign-out forms
 *  carry the browser's endpoint in a hidden field. Never throws and
 *  never hangs past its timeout: sign-out must always succeed, push is
 *  the delivery nicety. RLS own-rows reaches the row (this browser's
 *  last save made the signed-in user its owner); a row the caller can't
 *  see just no-ops. */
export async function removePushSubscription(endpoint: string): Promise<boolean> {
  'use server';
  if (!endpoint) return false;
  try {
    const supabase = createSupabaseRequestClient();
    await Promise.race([
      supabase.from('push_subscriptions').delete().eq('endpoint', endpoint),
      new Promise((resolve) => setTimeout(resolve, REMOVAL_TIMEOUT_MS)),
    ]);
    return true;
  } catch {
    // Network down, endpoint already gone — the row lingers until the
    // push service reports the endpoint dead (pushToUsers prunes those).
    return false;
  }
}
