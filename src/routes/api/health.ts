// The connectivity heartbeat's probe (card #147): the one endpoint whose
// whole job is to answer "is this origin reachable right now". The
// heartbeat (lib/offline-state.ts) sends HEAD /api/health with a 3 s
// timeout only when the browser's online/offline events and the realtime
// socket disagree, or after a failed probe.
//
// Constraints, all load-bearing:
//   * Public — it must answer signed-out, so the auth guard's /api/
//     allow-list covers it (src/server/auth-guard.ts).
//   * Uncached — no-store, so neither the browser's HTTP cache nor any
//     layer between can replay a stale 200 as a false "online" (the
//     service worker passes it network-only, src/sw.ts).
//   * No database work — it must stay reachable exactly when Supabase
//     is not; reachability of THIS origin is the whole signal.
//   * Reveals nothing — no version, uptime or build info; health of the
//     app is not public data, only reachability is.
import type { APIHandler } from 'filesystem-routing/api';

export const GET: APIHandler = () =>
  new Response('ok', {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  });

// HEAD is what the heartbeat sends — no body to allocate on either side.
// (A HEAD request would also fall back to GET above; the explicit handler
// keeps the probe body-free on every runtime.)
export const HEAD: APIHandler = () =>
  new Response(null, {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
