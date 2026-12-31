// A deleted account takes its analytics along (ADR-0044). The database keeps the
// ids of deleted accounts until this told PostHog to erase the person, their
// events and their recordings. PostHog does it within days. It needs a key that
// may delete people, which only the maintainer can set: without it the ids wait.
import { env } from 'virtual:solid-env/server';

import { logWarn } from '../lib/logger';
import { createSupabaseServiceClient } from './supabase';

const ASK_EVERY_MS = 30 * 60_000;
let askedAt = 0;

/** Call after answering a request. Never throws. */
export async function maybeEraseAnalytics(now = Date.now()): Promise<void> {
  const { POSTHOG_ERASE_KEY: key, POSTHOG_PROJECT_ID: project, POSTHOG_APP_HOST: host } = env;
  if (!key || !project || now - askedAt < ASK_EVERY_MS) return;
  askedAt = now;
  try {
    const service = createSupabaseServiceClient();
    const { data } = await service.rpc('claim_analytics_erasures');
    const ids = (data ?? []) as string[];
    if (ids.length === 0) return;
    const response = await fetch(
      `${(host ?? 'https://us.posthog.com').replace(/\/+$/, '')}/api/projects/${project}/persons/bulk_delete/`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ distinct_ids: ids, delete_events: true, delete_recordings: true }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    await response.body?.cancel();
    if (!response.ok) {
      logWarn('analytics-erasure', 'refused', { status: response.status, waiting: ids.length });
      return; // claimed again in an hour
    }
    await service.rpc('finish_analytics_erasures', { p_account_ids: ids });
  } catch {
    // Claimed again in an hour.
  }
}
