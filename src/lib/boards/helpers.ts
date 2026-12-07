// Shared validation, text and session helpers for the boards module.
// Every domain file calls these; they import no sibling, so the module
// graph stays acyclic.
import { getRequestEvent } from '@solidjs/web';

import { AuthRequiredError } from '../auth-required';
import { OrbitError } from '../errors/catalogue';
import { requireUser as requireLocalUser } from '../require-user';
import { logWarn } from '../logger';
import type { createSupabaseRequestClient } from '../../server/supabase';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Perf: reads slower than this log a server-side warning (the client-side
 *  marks in lib/perf.ts carry the full user-perceived latency; these logs
 *  isolate the database's share — see docs/architecture/performance.md). */
const SLOW_READ_MS = 500;

export function warnSlow(startedAt: number, what: string): void {
  const ms = Date.now() - startedAt;
  if (ms > SLOW_READ_MS) logWarn('perf', 'slow_read', { read: what, ms });
}
export function assertId(id: string, what: string): string {
  if (!UUID.test(id)) throw new Error(`Invalid ${what}`);
  return id;
}

export function cleanText(value: unknown, what: string, max: number): string {
  const text = String(value ?? '').trim();
  if (!text) throw new Error(`${what} cannot be empty`);
  return text.slice(0, max);
}

/** Comment and chat bodies are refused over the database's 1–4,000
 *  check, never silently cut (#225): the MCP schema carries the same
 *  cap, the edge function enforces it, and the SQL ops would left()
 *  anything longer — so this is the web's half of keeping the surfaces
 *  identical. */
const BODY_MAX = 4000;
export function cleanBody(value: unknown, what: string): string {
  const text = String(value ?? '').trim();
  if (!text) throw new OrbitError('VALIDATION', `${what} cannot be empty`);
  // Code points, as the database's char_length counts them.
  if ([...text].length > BODY_MAX) {
    throw new OrbitError('VALIDATION', `${what} must be at most 4,000 characters`);
  }
  return text;
}

/** #272: list descriptions REFUSE over 2,000, never cut — the same
 *  refuse-never-cut rule cleanBody carries for comment/chat bodies
 *  (#225), one cap over. The MCP edge schema caps agents at the same
 *  2,000 (boards.ts maxLength) and the SQL op would left() anything
 *  longer, so this is the web's half of keeping every surface identical.
 *  Code points, as the database's char_length counts them. */
export const LIST_DESCRIPTION_MAX = 2000;

/** The over-length message for a list description — the count against
 *  the limit, so the editing surface can show it before sending. Null
 *  when the text fits. */
export function listDescriptionError(value: unknown): string | null {
  const length = [...String(value ?? '')].length;
  if (length <= LIST_DESCRIPTION_MAX) return null;
  return `List description must be at most 2,000 characters (this one is ${length.toLocaleString(
    'en-US',
  )}) — shorten it and try again`;
}

export async function requireUser(supabase: ReturnType<typeof createSupabaseRequestClient>) {
  // Board content is everyday territory: the shared local gate (card
  // #127) verifies the token's signature and expiry without an Auth
  // round trip, with this module's throwing contract preserved.
  const user = await requireLocalUser(supabase);
  if (!user) throw new AuthRequiredError();
  return user;
}

/**
 * The workspace this device is pointed at: the cookie choice when it names
 * a workspace the caller belongs to, else null.
 */
export async function currentWorkspaceId(
  supabase: ReturnType<typeof createSupabaseRequestClient>,
): Promise<string | null> {
  const event = getRequestEvent();
  const header = event?.request.headers.get('cookie') ?? '';
  const match = header.match(/(?:^|;\s*)ob_ws=([0-9a-f-]{36})/);
  const candidate = match?.[1];
  if (!candidate) return null;
  const user = await requireLocalUser(supabase);
  if (!user) return null;
  const { data } = await supabase
    .from('workspace_members')
    .select('workspace_id')
    .eq('workspace_id', candidate)
    // RLS shows peers' rows too — only MY membership makes a workspace
    // "current". A stale cookie (workspace deleted and recreated, or I
    // was removed from it) must NOT resolve.
    .eq('user_id', user.id)
    .maybeSingle();
  return data?.workspace_id ?? null;
}
