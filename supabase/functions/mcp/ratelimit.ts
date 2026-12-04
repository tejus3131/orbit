// Best-effort rate limiting: Supabase Edge Functions may run several
// isolates, so a per-isolate bucket throttles rather than hard-caps —
// still enough to make hammering the unauthenticated endpoints costly.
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
