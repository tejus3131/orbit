// Shared helpers used by both the HTTP entry (./http.ts) and the OAuth
// routes (./oauth.ts): the CORS header set, the JSON response builder,
// and the SHA-256 hex digest.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  // Browser-based clients (MCP Inspector, web harnesses) send the MCP
  // headers on every request; a preflight that doesn't list them fails
  // before the request is ever made.
  'Access-Control-Allow-Headers':
    'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID',
  'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
  // WWW-Authenticate carries resource_metadata — browser clients can only
  // start OAuth discovery from a 401 if they're allowed to read it.
  // X-Request-Id is the error-ID handle a user report shares with the
  // failure log line (card #122).
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate, X-Request-Id',
};

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS, ...extra },
  });
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The service client (the project's secret key, no session) as this
 *  bundle types it: the factory's return type is INFERRED,
 *  deliberately — annotating it with ReturnType<typeof createClient>
 *  resolves the pinned supabase-js generics strictly (rows as never),
 *  the typed-client contract oauth.ts's payload casts ride, while the
 *  inferred type keeps this bundle's reads loose. */
export function serviceClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), {
    auth: { persistSession: false },
  });
}

export type ServiceClient = ReturnType<typeof serviceClient>;

/** The project's secret key (`sb_secret_…`) named `default`, from the
 * dictionary the platform (and the local runtime) injects. Used by the
 * HTTP entry's clients and by the keyed limits (the proxy's MAC below
 * is verified with the same value). */
export function secretKey(): string {
  const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
  if (!keys.default) throw new Error('SUPABASE_SECRET_KEYS has no key named "default"');
  return keys.default;
}

/** HMAC-SHA256 hex — the app Worker authenticates the client address it
 * forwards with this (the only value both halves hold; the secret
 * itself never crosses the wire). */
export async function hmacSha256Hex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
