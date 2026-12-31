// The app's leveled logger (card #140): the console.* replacement for
// every surface the request-scoped serverLog does not own — the
// realtime producers, the push fan-out, the browser channels. One JSON
// line per call (the shape serverLog set, card #122): Workers Logs
// greps it, devtools tolerates it.
//
// Levels: debug is dev/test only — compiled out of production by the
// same import.meta.env.DEV gate the telemetry sink uses, so a chatty
// producer (a fold trace per batch) stays out of the Workers Logs
// daily budget; warn and error are always on.
//
// The no-content rule (docs/runbooks/observability.md rule 3) is the
// API contract: `reason` is a STATIC string authored at the call site,
// and `fields` carries vetted scalars (counts, ms, id handles). Never
// message text, names, emails or tokens. An Error's message is the one
// field that freely carries user content, so logError keeps only the
// sanitized NAME and the frame-only STACK (errors/sanitize.ts).
//
// console.* lives in this module and src/server/logger.ts, nowhere
// else: oxlint's no-console is an error and these two files are its
// whole exemption list (oxlint.config.ts).
import { safeErrorName, sanitizeStack } from './errors/sanitize';

export type LogLevel = 'debug' | 'warn' | 'error';

/** Vetted scalars only (counts, ms, UUID handles) — the observability
 * allowlist's rule 3; a field a call site has not vetted does not
 * belong here. */
export type LogFields = Record<string, string | number | boolean | null>;

/** Where warnings and errors go besides the console: PostHog. The browser and
 *  the server each set their own (lib/telemetry.ts, server/logger.ts). */
export type LogSink = (
  level: 'warn' | 'error',
  scope: string,
  reason: string,
  fields: LogFields,
) => void;
let sink: LogSink | null = null;
export function setLogSink(next: LogSink | null): void {
  sink = next;
}

function emit(level: LogLevel, scope: string, reason: string, fields?: LogFields): void {
  if (level !== 'debug') sink?.(level, scope, reason, fields ?? {});
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    scope,
    reason,
    ...fields,
  });
  if (level === 'error') console.error(payload);
  else if (level === 'warn') console.warn(payload);
  else console.log(payload);
}

/** Diagnostic lines — fold/resync traces, first-yield marks. Dev and
 *  test only: production builds never emit them. */
export function logDebug(scope: string, reason: string, fields?: LogFields): void {
  if (!import.meta.env.DEV) return;
  emit('debug', scope, reason, fields);
}

/** An unexpected-but-handled condition worth reading weekly. */
export function logWarn(scope: string, reason: string, fields?: LogFields): void {
  emit('warn', scope, reason, fields);
}

/** A caught, degraded failure. `error` is optional — some failures are
 *  facts, not throwables ("no valid session"). Its name and stack are
 *  what survives; the message never travels. */
export function logError(scope: string, reason: string, error?: unknown, fields?: LogFields): void {
  emit('error', scope, reason, {
    ...(error === undefined ? {} : { error_name: safeErrorName(error) }),
    ...(error === undefined ? {} : { stack: sanitizeStack((error as { stack?: unknown })?.stack) }),
    ...fields,
  });
}
