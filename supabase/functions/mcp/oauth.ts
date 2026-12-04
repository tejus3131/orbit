import type { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';
import { json, sha256Hex } from './helpers.ts';

// ── OAuth: browser-based authorization (the MCP spec flow) ────────────────
// The edge function is the OAuth RESOURCE SERVER. The app origin is the
// authorization server (it serves /.well-known/oauth-authorization-server
// at its root and hosts the consent page); the app also proxies MCP traffic
// at <app>/api/mcp, so the PUBLIC resource URL — what discovery documents
// and 401 challenges advertise — is that proxy path, not this direct
// Supabase URL. The direct URL keeps working as a fallback entry point.

export const APP_ORIGIN = Deno.env.get('APP_ORIGIN') ?? 'https://orbit.tejusgupta.dev';
// Unused today, but deleting it is a functional change to the MCP surface,
// not lint housekeeping — left alone by #160's no-refactor scope.
// deno-lint-ignore no-unused-vars
const RESOURCE_URL = `${new URL(Deno.env.get('SUPABASE_URL') ?? 'https://supabase.co').origin}/functions/v1/mcp`;
export const MCP_PUBLIC_URL = Deno.env.get('MCP_PUBLIC_URL') ?? `${APP_ORIGIN}/api/mcp`;

/** base64url(SHA-256(x)) — the PKCE S256 challenge of a verifier. */
async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  let bin = '';
  for (const byte of new Uint8Array(digest)) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The redirect-URI rule — MIRRORS src/lib/mcp-redirect.ts (the
 * consent flow's copy, which has the tests); keep the two in step.
 * https anywhere; http on loopback only (any port); and RFC 8252
 * private-use schemes of native apps (Cursor registers
 * cursor://anysphere.cursor-mcp/oauth/callback). Browser-executable and
 * local-state schemes, fragments and embedded credentials are refused. */
const BLOCKED_REDIRECT_SCHEMES = new Set([
  'javascript:', 'data:', 'file:', 'blob:', 'vbscript:', 'about:', 'filesystem:', 'ftp:',
  'ws:', 'wss:', 'mailto:', 'tel:', 'sms:', 'intent:', 'chrome:', 'chrome-extension:', 'view-source:',
]);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
function safeRedirectUri(uri: string): boolean {
  if (uri.length === 0 || uri.length > 512) return false;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return u.hostname.length > 0;
  if (u.protocol === 'http:') return LOOPBACK_HOSTS.has(u.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && !BLOCKED_REDIRECT_SCHEMES.has(u.protocol);
}

/** POST /register — RFC 7591 dynamic client registration, stateless.
 *
 * VS Code (and other MCP harnesses) auto-register before the browser
 * flow: they POST their redirect URIs and expect a client_id back.
 * Orbit treats the client_id as a presentation-consistency label,
 * not a credential — the authorize and /token steps only require that
 * the SAME client_id and redirect_uri come back, and PKCE (S256) is
 * the real client authentication. So there is nothing to persist: the
 * endpoint validates the redirect URIs against the same rule the
 * consent page enforces and mints an opaque id. Per-client records
 * (display names, revocation) can move here later without changing
 * the protocol shape. */
export async function oauthRegister(request: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return oauthError(400, 'invalid_client_metadata', 'Body must be a JSON object.');
  }
  const uris = body['redirect_uris'];
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) {
    return oauthError(400, 'invalid_redirect_uri', 'redirect_uris must list 1-10 URIs.');
  }
  for (const uri of uris) {
    if (typeof uri !== 'string' || uri.length > 512 || !safeRedirectUri(uri)) {
      return oauthError(
        400,
        'invalid_redirect_uri',
        'Unsupported redirect URI — https, http on loopback, or a native-app scheme.',
      );
    }
  }
  const clientId = `fdmcp_${crypto.randomUUID().replace(/-/g, '')}`;
  const name = typeof body['client_name'] === 'string' ? body['client_name'].slice(0, 100) : undefined;
  return json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(name !== undefined ? { client_name: name } : {}),
      redirect_uris: uris,
      grant_types: ['authorization_code'],
      response_types: ['code'],
      // No client secret: public clients authenticate with PKCE.
      token_endpoint_auth_method: 'none',
    },
    201,
    { 'Cache-Control': 'no-store' },
  );
}

export function oauthError(
  status: number,
  code: string,
  description: string,
  extra: Record<string, string> = {},
): Response {
  return json({ error: code, error_description: description }, status, {
    'Cache-Control': 'no-store',
    ...extra,
  });
}

/** GET /.well-known/* — OAuth discovery for MCP clients. */
export function oauthDiscovery(pathname: string): Response | null {
  if (pathname.endsWith('/.well-known/oauth-protected-resource')) {
    return json(
      // The advertised resource is the app's PROXY path (MCP_PUBLIC_URL):
      // users should configure and discover <app>/api/mcp, never this
      // direct Supabase URL. The authorization server is the APP origin —
      // supabase.co's path-insertion and origin-root well-known URLs are
      // unroutable, so clients doing RFC 8414 discovery against it (VS Code)
      // fail. The app serves /.well-known/oauth-authorization-server at its
      // origin root, which every client can reach.
      { resource: MCP_PUBLIC_URL, authorization_servers: [APP_ORIGIN] },
      200,
      { 'Cache-Control': 'public, max-age=3600' },
    );
  }
  if (pathname.endsWith('/.well-known/oauth-authorization-server')) {
    return json(
      {
        // Kept in sync with the app's /.well-known/oauth-authorization-server
        // route so both origins advertise the same issuer and endpoints.
        issuer: APP_ORIGIN,
        authorization_endpoint: `${APP_ORIGIN}/mcp/authorize`,
        token_endpoint: `${MCP_PUBLIC_URL}/token`,
        // RFC 7591: harnesses (VS Code) auto-register before the browser
        // flow; the endpoint is stateless (PKCE is the authentication).
        registration_endpoint: `${MCP_PUBLIC_URL}/register`,
        // RFC 8414 field names (`*_supported`) — the RFC 7591 client names
        // (`response_types`) fail strict clients' schema validation.
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code'],
        code_challenge_methods_supported: ['S256'],
        // Public clients only: PKCE is the authentication.
        token_endpoint_auth_methods_supported: ['none'],
        // RFC 9207: the consent flow appends `iss` to every callback.
        authorization_response_iss_parameter_supported: true,
      },
      200,
      { 'Cache-Control': 'public, max-age=3600' },
    );
  }
  return null;
}

/** The consent-code row. The edge function's client is untyped (no
 *  generated database types on Deno), so the row shape is declared here
 *  — it mirrors the mcp_auth_codes migration and is asserted at the
 *  single read below. */
type McpAuthCode = {
  id: string;
  user_id: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  expires_at: string;
  used_at: string | null;
  workspace_scope: string[] | null;
  allowed_ops: string[] | null;
  workspace_ops: Record<string, string[]> | null;
  connection_name: string | null;
};

/** POST /token — the authorization_code + PKCE exchange. Single-use
 * codes, 10-minute TTL, redirect_uri and client_id must match, and the
 * minted credential is a normal api_tokens PAT (shared revocation and
 * last-used tracking with the profile page). */
export async function oauthTokenExchange(request: Request, service: ReturnType<typeof createClient>): Promise<Response> {
  const contentType = request.headers.get('content-type') ?? '';
  let params: URLSearchParams;
  if (contentType.includes('application/json')) {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    params = new URLSearchParams();
    for (const [key, value] of Object.entries(body)) params.set(key, String(value));
  } else {
    // URLSearchParams percent-decodes application/x-www-form-urlencoded
    // per RFC 6749 — redirect_uri=https%3A%2F%2F… must match the stored
    // raw URI after decoding (round-3: the manual split didn't decode).
    params = new URLSearchParams(await request.text());
  }
  const grantType = params.get('grant_type');
  const code = params.get('code');
  const verifier = params.get('code_verifier');
  // client_id rides the body for public clients; some harnesses send it
  // as HTTP Basic (client_secret_basic with an empty secret) instead.
  let clientId = params.get('client_id');
  if (!clientId) {
    const basic = /^Basic\s+(.+)$/i.exec(request.headers.get('authorization') ?? '');
    if (basic) {
      try {
        const decoded = atob(basic[1]!.trim());
        const user = decoded.slice(0, decoded.includes(':') ? decoded.indexOf(':') : undefined);
        clientId = decodeURIComponent(user) || null;
      } catch {
        // Malformed header — falls through to the missing-client_id error.
      }
    }
  }
  const redirectUri = params.get('redirect_uri');

  if (grantType !== 'authorization_code') {
    return oauthError(400, 'unsupported_grant_type', 'only authorization_code is supported');
  }
  if (!code || !verifier || !clientId || !redirectUri) {
    return oauthError(400, 'invalid_request', 'code, code_verifier, client_id and redirect_uri are required');
  }

  const { data: storedData } = await service
    .from('mcp_auth_codes')
    .select('id, user_id, client_id, redirect_uri, code_challenge, expires_at, used_at, workspace_scope, allowed_ops, workspace_ops, connection_name')
    .eq('code_hash', await sha256Hex(code))
    .maybeSingle();
  const stored = storedData as McpAuthCode | null;
  if (!stored || stored.used_at || new Date(stored.expires_at) < new Date()) {
    return oauthError(400, 'invalid_grant', 'code is unknown, expired, or already used');
  }
  if (stored.client_id !== clientId || stored.redirect_uri !== redirectUri) {
    return oauthError(400, 'invalid_grant', 'client_id or redirect_uri does not match');
  }
  if ((await pkceChallenge(verifier)) !== stored.code_challenge) {
    return oauthError(400, 'invalid_grant', 'PKCE verification failed');
  }

  // Single-use: claim the code; a racing exchange finds nothing. The
  // payload casts ride the untyped client (its builder types rows as
  // `never`); the row type above owns the shape.
  const { data: claimed } = await service
    .from('mcp_auth_codes')
    .update({ used_at: new Date().toISOString() } as never)
    .eq('id', stored.id)
    .is('used_at', null)
    .select('id')
    .maybeSingle();
  if (!claimed) {
    return oauthError(400, 'invalid_grant', 'code is unknown, expired, or already used');
  }

  const token = `orb_${Array.from(crypto.getRandomValues(new Uint8Array(24)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')}`;
  const { error: insertError } = await service.from('api_tokens').insert({
    user_id: stored.user_id,
    // The user-named connection from the consent page; the generated
    // fallback only appears for pre-naming clients.
    name: (stored.connection_name || `MCP: ${clientId}`).slice(0, 80),
    token_hash: await sha256Hex(token),
    workspace_scope: stored.workspace_scope ?? null,
    allowed_ops: stored.allowed_ops ?? null,
    workspace_ops: stored.workspace_ops ?? null,
  } as never);
  if (insertError) {
    return oauthError(500, 'server_error', 'could not mint the token');
  }
  return json(
    { access_token: token, token_type: 'Bearer' },
    200,
    { 'Cache-Control': 'no-store' },
  );
}
