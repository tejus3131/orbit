// Events the web server sends to PostHog itself. Logs and traces are gone after
// two weeks; what someone may ask about months later has to be an event, which
// is kept for a year (docs/runbooks/observability.md). Ids, names of functions,
// codes, counts and timings only, and never whose request it was: the privacy
// policy keeps an account id in logs for at most 30 days, and links a year of
// use to a person only when they accepted that, which the browser knows.
import { env } from 'virtual:solid-env/server';

import { runDetached } from './exceptions';

type Properties = Record<string, unknown>;
export type ServerEvent = {
  event: string;
  properties: Properties;
};

/** Send events and say when it is done. A failed send is a lost event, never
 *  an error. */
export async function deliver(events: ServerEvent[]): Promise<void> {
  const host = env.POSTHOG_HOST;
  const token = env.POSTHOG_KEY;
  if (!host || !token || events.length === 0) return;
  const timestamp = new Date().toISOString();
  await fetch(`${host.replace(/\/+$/, '')}/batch/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      api_key: token,
      batch: events.map(({ event, properties }) => ({
        event,
        distinct_id: 'orbit-server',
        timestamp,
        properties: {
          ...properties,
          app_environment: import.meta.env?.VITE_APP_ENV ?? 'local',
          release: import.meta.env?.VITE_RELEASE ?? null,
          source: 'server',
          $process_person_profile: false,
        },
      })),
    }),
    signal: AbortSignal.timeout(2500),
  })
    .then((response) => response.body?.cancel())
    .catch(() => undefined);
}

/** Send events without waiting. */
export function sendEvents(events: ServerEvent[]): void {
  void runDetached(deliver(events));
}
