// Events the web server sends to PostHog itself. Logs and traces are gone after
// two weeks; what someone may ask about months later has to be an event, which
// is kept for a year (docs/runbooks/observability.md). Ids, names of functions,
// codes, counts and timings only. Whose request it was goes along only when that
// person said yes to being recorded (server/recorded.ts, ADR-0044).
import { env } from 'virtual:solid-env/server';

import { runDetached } from './exceptions';

type Properties = Record<string, unknown>;
export type ServerEvent = {
  event: string;
  properties: Properties;
  /** The account it is about, only with their yes. */
  accountId?: string | null;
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
      batch: events.map(({ event, properties, accountId }) => ({
        event,
        distinct_id: accountId ?? 'orbit-server',
        timestamp,
        properties: {
          ...properties,
          app_environment: import.meta.env?.VITE_APP_ENV ?? 'local',
          release: import.meta.env?.VITE_RELEASE ?? null,
          source: 'server',
          ...(accountId ? {} : { $process_person_profile: false }),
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

/** An email was handed to the service that sends it, or refused by it. Never to
 *  whom. Every email Orbit sends comes through here, or a broken one goes unseen. */
export function emailSent(
  kind: 'sign_in' | 'invite' | 'news' | 'test',
  ok: boolean,
  status: number | null,
): void {
  sendEvents([{ event: 'email_sent', properties: { kind, ok, status } }]);
}
