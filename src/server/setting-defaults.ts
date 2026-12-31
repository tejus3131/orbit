// Asks PostHog which defaults a person gets, and keeps the answer in the
// database, where the notification rules read it too (0174).
import { env } from 'virtual:solid-env/server';

import { posthogEvaluateFlags } from '../lib/flags/provider';
import { defaultsFrom } from '../lib/setting-defaults';
import { runDetached } from './exceptions';
import { createSupabaseServiceClient } from './supabase';

const ASK_EVERY_MS = 60 * 60_000;
const NEW_ACCOUNT_MS = 10 * 60_000;
/** A new person's first page waits this long at most for its defaults. */
const FIRST_PAGE_MS = 800;
const MAX_REMEMBERED = 5_000;

const asked = new Map<string, number>();

async function ask(accountId: string, host: string, token: string, timeoutMs?: number) {
  const raw = await posthogEvaluateFlags({
    host,
    token,
    distinctId: accountId,
    workspaceId: null,
    timeoutMs,
  });
  const values = defaultsFrom(raw);
  if (Object.keys(values).length === 0) return;
  await createSupabaseServiceClient().rpc('give_setting_defaults', {
    p_account_id: accountId,
    p_values: values,
  });
}

/** Refresh a person's defaults, at most once an hour. Everyone but a brand new
 *  account keeps what they have until their next page. True when the caller
 *  should read them again. */
export async function refreshSettingDefaults(
  account: { id: string; created_at: string },
  now = Date.now(),
): Promise<boolean> {
  const host = env.POSTHOG_HOST;
  const token = env.POSTHOG_KEY;
  if (!host || !token || now - (asked.get(account.id) ?? 0) < ASK_EVERY_MS) return false;
  if (asked.size >= MAX_REMEMBERED) asked.clear();
  asked.set(account.id, now);
  const isNew = now - Date.parse(account.created_at) < NEW_ACCOUNT_MS;
  const done = ask(account.id, host, token, isNew ? FIRST_PAGE_MS : undefined).then(
    () => true,
    () => false,
  );
  if (isNew) return done;
  void runDetached(done);
  return false;
}
