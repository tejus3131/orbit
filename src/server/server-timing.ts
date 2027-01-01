// Server-Timing for server functions (card #125) — the server-side half
// of the performance baseline. The client marks (lib/perf.ts) measure
// what the BROWSER waits for; this header measures what the SERVER spent
// inside a server-function call: auth (Supabase auth round trips), db
// (REST/RPC round trips) and the call's total wall time, plus the count
// of Supabase round trips. The nightly perf journey
// (e2e/perf.spec.ts, docs/runbooks/ci-cd.md W6) harvests it per call;
// the ResourceTiming/Server-Timing view in the browser's devtools reads
// it per request.
//
// What it must never contain (the review line in the card): anything
// beyond timings and a count — no SQL, no row ids, no tokens, no
// paths. The classification below is by URL path PREFIX only.
//
// Mechanism: the middleware (below) creates the per-request totals on
// `event.locals` for `/_server/*` requests — the requests the
// framework dispatches to 'use server' functions (plus their /data and
// /live transports). The Supabase clients (server/supabase.ts) read
// the totals off the request event when they are created inside a
// server function and wrap their fetch: every Supabase HTTP round trip
// lands in the bucket its URL classifies into. The header is appended
// to the RESPONSE the chain returns — not the response stub, which the
// server-function transport commits before the middleware's next()
// resolves (a stub write after that is dropped with
// [LATE_HEADER_WRITE]; docs/standards/security.md records the same
// ordering constraint for pages, where the streamed head commits the
// stub even earlier).
import type { StartMiddleware } from '@solidjs/vite-plugin';

/** The per-request tally the Supabase fetch wrapper accumulates. */
export type ServerTimingTotals = {
  /** Wall time of Supabase auth calls (`/auth/v1/*`) — ms. */
  authMs: number;
  /** Wall time of Supabase data calls (REST, RPC, storage) — ms. */
  dbMs: number;
  /** Every Supabase HTTP round trip this request made (auth + db). */
  trips: number;
  /** When each round trip ran, for the request's trace. */
  parts: {
    name: string;
    start: number;
    end: number;
    attributes?: Record<string, string | number | null>;
  }[];
};

declare module '@solidjs/web' {
  interface RequestEventLocals {
    /** The Server-Timing tally for this /_server request. Set by the
     *  middleware below; read by the instrumented Supabase fetch. */
    serverTiming?: ServerTimingTotals;
  }
}

/** Which bucket a Supabase fetch URL belongs to. Path prefix only —
 *  the header must never carry query strings or ids. */
export function timingBucketOf(url: string): 'auth' | 'db' {
  try {
    const path = new URL(url).pathname;
    return path.includes('/auth/v1/') ? 'auth' : 'db';
  } catch {
    return 'db'; // an unparseable URL is a data call by elimination
  }
}

/** What a round trip asked for, for the trace: the table, the database function
 *  or the sign-in step. Only these names, which are ours: never the filter
 *  after `?`, nor a file's path. */
export function partNameOf(url: string): string {
  try {
    const [area, , ...rest] = new URL(url).pathname.split('/').filter(Boolean);
    const name = (value: string | undefined) => (/^[a-z_]{1,64}$/.test(value ?? '') ? value : '');
    if (area === 'rest') {
      return rest[0] === 'rpc' ? `db rpc ${name(rest[1])}`.trim() : `db ${name(rest[0])}`.trim();
    }
    return area === 'auth' ? `auth ${name(rest[0])}`.trim() : `supabase ${name(area)}`.trim();
  } catch {
    return 'supabase';
  }
}

/** Round to 0.1 ms — the header stays short, sub-millisecond noise drops. */
function dur(ms: number): string {
  return (Math.round(ms * 10) / 10).toString();
}

/** The header value: auth / db / total entries plus the round-trip count
 *  (the spec allows only dur and desc params; the count rides desc). */
export function formatServerTiming(totals: ServerTimingTotals, totalMs: number): string {
  return [
    `auth;dur=${dur(totals.authMs)}`,
    `db;dur=${dur(totals.dbMs)}`,
    `total;dur=${dur(totalMs)}`,
    `supabase;desc="round-trips=${totals.trips}"`,
  ].join(', ');
}

/** A fetch that tallies every Supabase round trip into `totals`. The
 *  wrapped call is untouched — timing wraps, never alters. */
export function timedFetch(totals: ServerTimingTotals): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const startedAt = Date.now();
    let status: number | null = null;
    try {
      const response = await fetch(input, init);
      status = response.status;
      return response;
    } finally {
      totals.trips += 1;
      const ms = Date.now() - startedAt;
      const bucket = timingBucketOf(url);
      if (bucket === 'auth') totals.authMs += ms;
      else totals.dbMs += ms;
      if (totals.parts.length < 50) {
        totals.parts.push({
          name: partNameOf(url),
          start: startedAt,
          end: startedAt + ms,
          attributes: { bucket, status },
        });
      }
    }
  };
}

/** The server-function requests this header is emitted on (the frame's
 *  mount; parseServerFunctionAddress in @solidjs/web accepts
 *  /_server, /_server/data and /_server/live under it). */
const SERVER_FN_MOUNT = '/_server/';

export const serverTiming: StartMiddleware = async (event, next) => {
  const path = new URL(event.request.url).pathname;
  if (!path.startsWith(SERVER_FN_MOUNT)) return next();

  const startedAt = Date.now();
  const totals: ServerTimingTotals = { authMs: 0, dbMs: 0, trips: 0, parts: [] };
  event.locals.serverTiming = totals;
  const response = await next();
  // Append (never set): the transport may already carry the frame's own
  // solid-* timing entries, and both belong on the wire.
  const headers = new Headers(response.headers);
  headers.append('Server-Timing', formatServerTiming(totals, Date.now() - startedAt));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
