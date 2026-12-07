// Client error reporting (card #122): the sanitized path from a thrown
// value to a telemetry event, shared by the error boundaries (card
// #118's three tiers) and the unhandled window-error/rejection sinks.
// The allowlist is the whole contract — error NAME, catalogue CODE,
// route PATTERN, release, ERROR ID, and a stack only when its frame
// lines carry no user content (sanitize.ts). The message never
// travels: it is the one field that freely carries card titles and
// emails.
//
// Rate limiting — the free-tier quota is a design constraint
// (observability.md rule 1): repeats of the same
// (source, panel, route, name, code) inside the dedupe window send
// once (a render loop rethrowing the same error at the same site
// cannot burn the allowance), and a hard per-load cap drops everything
// after it, so even many distinct failure shapes stay bounded.
import { isServer } from '@solidjs/web';

import { errorCodeOf } from './catalogue';
import { safeErrorName, sanitizeStack } from './sanitize';
import { routeNameOf } from '../route-name';
import { captureClientError, captureUiError, telemetryRuntime } from '../telemetry';

/** Where the error surfaced: the three boundary tiers (#118) plus the
 * two unhandled paths. */
export type ClientErrorSource = 'panel' | 'route' | 'app' | 'window' | 'rejection';

export type ClientErrorReport = {
  source: ClientErrorSource;
  error: unknown;
  /** The stable route PATTERN ('board', 'search', …) — never a raw path. */
  route: string;
  /** The panel name — panel sources only (the boundary catch's `panel`). */
  panel?: string;
  /** The boundary's error ID (the one its fallback shows); generated
   * here for the unhandled sources. */
  errorId?: string;
  /** An explicit code, when the caller reads one the error object does
   * not carry (the route boundary's AUTH_REQUIRED). */
  code?: string | null;
};

/** How long a repeat of the same error signature stays suppressed — a
 * render loop fires many times per second; a deliberate retry seconds
 * later is a new occurrence. */
const DEDUPE_WINDOW_MS = 5_000;
/** The per-load ceiling on reports: the quota guard of last resort. */
const REPORT_CAP = 20;
/** The dedupe Map's eviction threshold (long-lived sessions). */
const RECENT_MAX = 128;

let reported = 0;
const recent = new Map<string, number>();

/** Report a client error through the telemetry sink, deduped and
 * rate-limited. Boundary callers pass their error ID so the event the
 * user's report names is the event this sends; the unhandled sources
 * get an ID generated here. No-op on the server: SSR renders boundary
 * fallbacks too, and a module Map must never outlive a request (the
 * cache-counter rule in telemetry.ts). */
export function reportClientError(input: ClientErrorReport): void {
  if (isServer) return;
  const now = Date.now();
  const name = safeErrorName(input.error);
  // The caller's explicit code wins (the route boundary's
  // AUTH_REQUIRED read); otherwise the catalogue answer, or null.
  const code: string | null = input.code !== undefined ? input.code : errorCodeOf(input.error);
  const signature = `${input.source}|${input.panel ?? ''}|${input.route}|${name}|${code ?? ''}`;
  const seen = recent.get(signature);
  if (seen !== undefined && now - seen < DEDUPE_WINDOW_MS) {
    // Slide the window: a sustained loop keeps it closed, and the
    // suppressed occurrences never burn the quota.
    recent.set(signature, now);
    return;
  }
  if (reported >= REPORT_CAP) return;
  if (recent.size >= RECENT_MAX) {
    for (const [key, at] of recent) {
      if (now - at >= DEDUPE_WINDOW_MS) recent.delete(key);
    }
  }
  recent.set(signature, now);
  reported += 1;
  const stack = sanitizeStack((input.error as { stack?: unknown } | null | undefined)?.stack);
  const errorId = input.errorId ?? crypto.randomUUID();
  if (input.source === 'window' || input.source === 'rejection') {
    captureClientError({
      source: input.source,
      route: input.route,
      code: errorCodeOf(input.error),
      name,
      errorId,
      stack,
    });
  } else {
    captureUiError({
      panel: input.panel ?? input.source,
      route: input.route,
      code: code ?? 'UNKNOWN',
      errorId,
      name,
      stack,
    });
  }
}

/** Install the unhandled sinks (one sanitized `$exception` per window error /
 * rejection, through the same sanitiser). Mirrors startTelemetry's
 * contract: null (nothing to tear down) wherever no client runtime
 * exists — SSR and local dev — so a dev console stays quiet. */
export function startUnhandledErrorReporting(): (() => void) | null {
  if (isServer || !telemetryRuntime()) return null;
  const currentRoute = () => routeNameOf(window.location.pathname);
  const onError = (event: ErrorEvent) => {
    // event.error is undefined for string-only errors — 'Unknown' then;
    // the message itself is user content and never travels.
    reportClientError({ source: 'window', error: event.error, route: currentRoute() });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    reportClientError({ source: 'rejection', error: event.reason, route: currentRoute() });
  };
  addEventListener('error', onError);
  addEventListener('unhandledrejection', onRejection);
  return () => {
    removeEventListener('error', onError);
    removeEventListener('unhandledrejection', onRejection);
  };
}

/** Test-only: clear the dedupe window and the per-load cap. */
export function __resetErrorReportingForTests(): void {
  recent.clear();
  reported = 0;
}
