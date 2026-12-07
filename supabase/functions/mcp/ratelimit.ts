// Rate limiting, in two layers (card #116):
//  * the in-memory token buckets throttle per isolate — Supabase Edge
//    Functions may run several, so these cap bursts, not totals;
//  * the database-backed limits (migration 0120) are the real ceilings:
//    shared by every isolate and every entry point, keyed by the
//    caller's hashed address or the connection's id.
import { hmacSha256Hex, secretKey, sha256Hex, type ServiceClient } from './helpers.ts';

// Best-effort in-memory buckets: a per-isolate bucket throttles rather
// than hard-caps — still enough to make hammering costly before the
// database is reached.
const rateBuckets = new Map<string, { tokens: number; last: number }>();
export function rateAllow(key: string, capacity: number, refillPerSecond: number): boolean {
  if (rateBuckets.size > 5000) rateBuckets.clear();
  const now = Date.now();
  const bucket = rateBuckets.get(key) ?? { tokens: capacity, last: now };
  bucket.tokens = Math.min(capacity, bucket.tokens + ((now - bucket.last) / 1000) * refillPerSecond);
  bucket.last = now;
  if (bucket.tokens < 1) {
    rateBuckets.set(key, bucket);
    return false;
  }
  bucket.tokens -= 1;
  rateBuckets.set(key, bucket);
  return true;
}

export function clientIp(request: Request): string {
  // The LAST hop is appended by the trusted platform proxy; the first
  // is client-controlled (round-3: first-hop keying was spoofable).
  const hops = request.headers.get('x-forwarded-for')?.split(',').map((h) => h.trim()) ?? [];
  return hops[hops.length - 1] ?? 'unknown';
}

// The app Worker proxies MCP traffic (<app>/api/mcp), so its fetches
// arrive from a Cloudflare egress address, not the caller's. The proxy
// forwards the caller's platform-set address together with an HMAC of
// it under the project's secret key — the one value only the Worker and
// this function hold. A valid pair re-keys the request to the real
// caller; anything else (a direct client, a mismatched pair) keys on
// the platform-appended X-Forwarded-For hop. Either way the address is
// hashed before anything is stored: the database only ever sees
// sha256(address).
export const CLIENT_IP_HEADER = 'x-orbit-client-ip';
export const CLIENT_IP_MAC_HEADER = 'x-orbit-client-ip-mac';

export async function keyedClientKey(request: Request): Promise<string> {
  const claimed = request.headers.get(CLIENT_IP_HEADER);
  const mac = request.headers.get(CLIENT_IP_MAC_HEADER);
  if (claimed && mac && (await hmacSha256Hex(secretKey(), claimed)) === mac) {
    return sha256Hex(claimed);
  }
  return sha256Hex(clientIp(request));
}

/** One take against a database-backed limit (0120): returns the
 *  milliseconds the caller must wait, 0 when the request is allowed.
 *  A failed call allows the request: the work that follows — the token
 *  exchange's database reads, a tool call's mcp_exec — needs the same
 *  database moments later, so an unreachable counter already means the
 *  request cannot complete; refusing here would only add an outage of
 *  these endpoints to the database's own. */
export async function dbTake(service: ServiceClient, limit: string, key: string): Promise<number> {
  try {
    const { data, error } = await service.rpc('rate_limit_take_keyed', {
      p_limit: limit,
      p_key: key,
    });
    if (error) return 0;
    const wait = Number(data ?? 0);
    return Number.isFinite(wait) && wait > 0 ? wait : 0;
  } catch {
    return 0;
  }
}
