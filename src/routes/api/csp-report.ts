// The CSP violation report sink (card #219): both channels the
// report-only policy names — `report-uri` (the legacy JSON format
// Firefox and Safari still POST) and `report-to` (Chrome's Reporting
// API, declared by the Reporting-Endpoints header the middleware sets
// with the policy) — land here, so the browser, not the app, is the
// client. Violations become one structured line each in Workers Logs
// through serverLog (src/server/logger.ts).
//
// That makes every request hostile by default: the route is public and
// unauthenticated, and a report's own fields carry exactly what must
// never reach a log (tokens in query strings, IDs in paths, script
// samples, the user agent). The contract, all load-bearing:
//   * 204 for everything, throw for nothing — a report this endpoint
//     cannot use is dropped silently either way, and an error status
//     would just add a log line per malformed POST, the flood these
//     caps exist to prevent.
//   * only the two report content types are parsed, and at most 16 KB
//     of a body is even read (a real report is ~1 KB).
//   * the log line carries an allow-list and nothing else: the violated
//     directive, the blocked origin or CSP keyword, and the document's
//     route pattern (routeNameOf — a raw path with an ID in it never
//     travels). Query strings, fragments, full URLs, samples, the user
//     agent and every header are dropped unread.
import type { APIEvent, APIHandler } from 'filesystem-routing/api';

import { routeNameOf } from '../../lib/route-name';
import { serverLog } from '../../server/logger';

// A real report is ~1 KB; anything bigger is not a report, and a public
// endpoint must never hand a multi-megabyte body to the parser.
const MAX_BODY_BYTES = 16 * 1024;
// Chrome batches reports into one POST; more than a few violations per
// request is a flood, not a page.
const MAX_REPORTS_PER_REQUEST = 3;
// Per-isolate line budget (the /ingest proxy's limiter pattern,
// src/middleware.ts): isolate memory is private, so this caps one
// isolate's flood and doubles as a sampler when a violation is
// systemic; Cloudflare's DDoS layer is the global backstop.
const LOG_WINDOW_MS = 60_000;
const MAX_LINES_PER_WINDOW = 30;

let logWindowStart = 0;
let linesThisWindow = 0;

/** Spend one line of the current window's budget, false when it is spent. */
function lineBudgetLeft(): boolean {
  const now = Date.now();
  if (now - logWindowStart >= LOG_WINDOW_MS) {
    logWindowStart = now;
    linesThisWindow = 0;
  }
  if (linesThisWindow >= MAX_LINES_PER_WINDOW) return false;
  linesThisWindow += 1;
  return true;
}

/** The only fields a violation line may carry — the allow-list. */
type Violation = {
  directive: string | null;
  blocked: string | null;
  route: string | null;
};

// CSP directive names (`script-src-elem`, `img-src`, …): lowercase, up
// to 32 chars — twice the longest real one.
const DIRECTIVE_RE = /^[a-z][a-z0-9-]{0,31}$/;
// CSP keyword/scheme sources browsers report when there is no URL
// (`'inline'`, `'eval'`, `data:`, `blob:`, …).
const KEYWORD_RE = /^(?:'[a-z-]{1,15}'|[a-z][a-z0-9+.-]{0,15}:?)$/;

/** A directive name from the fixed vocabulary, else null. */
function directiveOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  return DIRECTIVE_RE.test(value) ? value : null;
}

/** A blocked source reduced to its origin or keyword — never a URL with
 * a path, query or fragment (an invite ID or a token can ride there). */
function blockedOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (KEYWORD_RE.test(value)) return value;
  try {
    const url = new URL(value);
    // Only http(s) has an origin worth logging; a full data:/blob: URL
    // is attacker text, and the bare `data:`/`blob:` forms already
    // matched the keyword pattern above.
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** The document's route pattern (routeNameOf) — never its raw path. */
function routeOf(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    return routeNameOf(new URL(raw).pathname);
  } catch {
    return null;
  }
}

function fieldsOf(body: Record<string, unknown>): Violation {
  return {
    directive: directiveOf(body.effectiveDirective ?? body.violatedDirective),
    blocked: blockedOf(body.blockedURL),
    route: routeOf(body.documentURL),
  };
}

function kebabFieldsOf(body: Record<string, unknown>): Violation {
  return {
    directive: directiveOf(body['effective-directive'] ?? body['violated-directive']),
    blocked: blockedOf(body['blocked-uri']),
    route: routeOf(body['document-uri']),
  };
}

/** The legacy shape (content-type application/csp-report): one object
 * with a `csp-report` member. Null when the shape does not hold. */
function legacyViolation(parsed: unknown): Violation | null {
  if (typeof parsed !== 'object' || parsed === null) return null;
  const report = (parsed as Record<string, unknown>)['csp-report'];
  if (typeof report !== 'object' || report === null) return null;
  const violation = kebabFieldsOf(report as Record<string, unknown>);
  return violation.directive === null ? null : violation;
}

/** One Reporting-API entry (content-type application/reports+json):
 * only `type: "csp-violation"` entries are CSP reports. */
function reportingViolation(entry: unknown): Violation | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const report = entry as Record<string, unknown>;
  if (report.type !== 'csp-violation') return null;
  if (typeof report.body !== 'object' || report.body === null) return null;
  const body = report.body as Record<string, unknown>;
  const violation = fieldsOf(body);
  return violation.directive === null ? null : violation;
}

/** Read at most MAX_BODY_BYTES; over the cap, null and the stream is
 * cancelled, so an unread body cannot hold the connection open. */
async function readCappedBody(request: Request): Promise<string | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || value === undefined) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) return null;
      chunks.push(value);
    }
  } finally {
    // Drain-or-close either way (Node keeps the connection, workerd the
    // request slot); a stream errored mid-read just re-fails here.
    void reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Parse the report JSON — null when over the cap or malformed. */
async function readJson(request: Request): Promise<unknown> {
  const body = await readCappedBody(request);
  if (body === null) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function emitViolation(violation: Violation): void {
  serverLog('warn', {
    route: violation.route,
    code: 'csp_violation',
    fields: { directive: violation.directive, blocked: violation.blocked },
  });
}

async function ingestLegacy(request: Request): Promise<void> {
  const violation = legacyViolation(await readJson(request));
  if (violation && lineBudgetLeft()) emitViolation(violation);
}

async function ingestReporting(request: Request): Promise<void> {
  const parsed = await readJson(request);
  if (!Array.isArray(parsed)) return;
  let logged = 0;
  for (const entry of parsed) {
    if (logged >= MAX_REPORTS_PER_REQUEST) return;
    const violation = reportingViolation(entry);
    if (!violation) continue;
    if (!lineBudgetLeft()) return;
    logged += 1;
    emitViolation(violation);
  }
}

function contentTypeOf(request: Request): string {
  return (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
}

export const POST: APIHandler = async (event: APIEvent) => {
  try {
    const type = contentTypeOf(event.request);
    if (type === 'application/csp-report') await ingestLegacy(event.request);
    else if (type === 'application/reports+json') await ingestReporting(event.request);
    // Anything else — wrong method shape, wrong content type — is not
    // read at all: this is a report sink, not a JSON echo.
  } catch {
    // Never throw on hostile input: the browser drops the report on any
    // answer, and a 500 would log a line per malformed POST.
  }
  return new Response(null, {
    status: 204,
    headers: { 'cache-control': 'no-store' },
  });
};
