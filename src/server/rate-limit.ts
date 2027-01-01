// Server-only: the database-backed request limits (migration 0120,
// card #116) for the paths the Worker owns. The sign-in email ceiling
// is counted here, before the Auth call; the MCP edge function owns its
// own endpoints' limits. Subjects are keyed by the caller's hashed
// platform-set address — no raw address is ever stored.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '../types/database.generated';

/** The service client the limits are taken through (the only role the
 *  database grants execute on the accounting helper). */
export type KeyedLimitClient = SupabaseClient<Database, 'public', 'public'>;

/** sha256(client address) — the key the database counts, or null when
 *  the platform set no address header (local development). Null means
 *  no key, and a keyless request is not counted — the same relaxation
 *  the seed applies to the ceilings themselves. Only Cloudflare's
 *  cf-connecting-ip becomes a key; it is set by the platform in front
 *  of every production request. */
export async function clientIpKey(request: Request): Promise<string | null> {
  const ip = request.headers.get('cf-connecting-ip');
  if (!ip) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** One take against a keyed limit: returns the milliseconds the caller
 *  must wait, 0 when allowed. A failed call allows the request, unless
 *  `whenUnknown` says otherwise: the sign-in email right after needs the
 *  same database, so an unreachable counter already means the request
 *  cannot complete — refusing here would only add a sign-in outage to
 *  the database's own. */
export async function takeKeyedLimit(
  supabase: KeyedLimitClient,
  limit:
    | 'sign_in_email'
    | 'mcp_register'
    | 'mcp_token'
    | 'mcp_tool_call'
    | 'link_preview'
    | 'link_preview_site',
  key: string,
  whenUnknown = 0,
): Promise<number> {
  try {
    const { data, error } = await supabase.rpc('rate_limit_take_keyed', {
      p_limit: limit,
      p_key: key,
    });
    if (error) return whenUnknown;
    const wait = Number(data ?? 0);
    return Number.isFinite(wait) && wait > 0 ? wait : 0;
  } catch {
    return whenUnknown;
  }
}

/** The sign-in email limit's name in the database catalogue. */
export const SIGN_IN_EMAIL_LIMIT = 'sign_in_email';

/** Retry-After is seconds (RFC 7231), never zero: a refusal never
 *  promises a wait shorter than a second. */
export function retryAfterSeconds(waitMs: number): number {
  return Math.max(1, Math.ceil(waitMs / 1000));
}
