// The server's $exception forward (card #122): every structured error
// line the server logger emits (the 5xx paths of server/logger.ts and
// server-config.ts's onError hook) is mirrored to PostHog as a
// `$exception` event in the same sanitized shape the client reporter
// uses (lib/errors/sanitize.ts, lib/telemetry.ts) — type, frame-only
// stacktrace, mechanism — with the REQUEST ID as the error id. That is
// the correlation contract: the id in the Workers Logs line, the
// X-Request-Id echoed on the response, and the `error_id` on the
// PostHog event are the same string, so one handle finds both.
//
// The raw error message never travels here either (it can carry card
// titles and emails — observability.md rule 3). The publishable project
// token (POSTHOG_KEY, public by design) is the only credential; the
// event goes straight to PostHog's /batch endpoint, the same surface
// the client SDK's proxy forwards to.
//
// Best-effort by contract: a forward that fails (no env, network,
// timeout, non-OK) is swallowed — telemetry must never turn a failing
// request into a second failure, and a dropped event is the safe side.
import { env } from 'virtual:solid-env/server';

import { stackFrames } from '../lib/errors/sanitize';

/** The allowlisted context a server error line may carry — the same
 *  fields serverLog emits, so the event and the log line agree. */
export type ServerExceptionContext = {
  request_id: string | null;
  route: string | null;
  code: string | null;
  name?: string | null;
  stack?: string | null;
  fields?: Record<string, unknown>;
};

/** Injectable for tests; defaults to the global fetch. */
export type ForwardOptions = { fetchImpl?: typeof fetch; timeoutMs?: number };

const DEFAULT_TIMEOUT_MS = 2500;

/** Hand the fetch to the runtime so it survives the response: on
 *  Cloudflare, `waitUntil` from 'cloudflare:workers' (the request-
 *  scoped global — no ctx handle needed; the Workers runtime keeps the
 *  task alive past the response). The import is deferred behind a
 *  variable so Node builds and tests never resolve it; there it just
 *  fails the (caught) dynamic import and the task rides the process
 *  lifetime. Never throws. */
export async function runDetached(task: Promise<unknown>): Promise<void> {
  try {
    const cfWorkers = 'cloudflare:workers';
    const cf = (await import(/* @vite-ignore */ cfWorkers)) as {
      waitUntil?: (p: Promise<unknown>) => void;
    };
    if (typeof cf?.waitUntil === 'function') {
      cf.waitUntil(task);
      return;
    }
  } catch {
    // Not a Workers runtime (Node dev, tests) — fall through.
  }
}

/** Build the $exception event properties — the client reporter's shape
 *  (lib/telemetry.ts exceptionProperties), server-side: no message, a
 *  frame-only stacktrace, handled: true (a 5xx is caught and logged,
 *  never unhandled), the request id as error id. */
export function serverExceptionProperties(
  context: ServerExceptionContext,
): Record<string, unknown> {
  const frames = stackFrames(context.stack ?? null, 'node:javascript');
  return {
    $exception_list: [
      {
        type: context.name ?? context.code ?? 'ServerError',
        ...(frames ? { stacktrace: { type: 'raw', frames } } : {}),
        mechanism: { handled: true, type: 'generic', synthetic: false, exception_id: 0 },
      },
    ],
    $exception_level: 'error',
    error_id: context.request_id,
    request_id: context.request_id,
    route: context.route,
    code: context.code,
    ...context.fields,
    app_environment: import.meta.env?.VITE_APP_ENV ?? 'local',
    release: import.meta.env?.VITE_RELEASE ?? 'dev',
  };
}

/** Mirror one server error line to PostHog. Synchronous fire-and-forget:
 *  returns immediately, the fetch rides waitUntil where available. */
export function forwardServerException(
  context: ServerExceptionContext,
  options: ForwardOptions = {},
): void {
  const host = env.POSTHOG_HOST;
  const token = env.POSTHOG_KEY;
  if (!host || !token) return; // no PostHog configured — the log line stands alone
  const payload = {
    api_key: token,
    batch: [
      {
        event: '$exception',
        // One synthetic identity for the server surface — a UUID here
        // would mint a person per failure; the request id rides the
        // event's error_id/request_id properties for correlation.
        distinct_id: 'orbit-server',
        timestamp: new Date().toISOString(),
        properties: serverExceptionProperties(context),
      },
    ],
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const send = (options.fetchImpl ?? fetch)(`${host.replace(/\/+$/, '')}/batch/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: controller.signal,
  })
    .catch(() => {
      // Swallowed by contract — a failed forward is a lost event,
      // never a thrown one.
    })
    .finally(() => clearTimeout(timer));
  void runDetached(send);
}
