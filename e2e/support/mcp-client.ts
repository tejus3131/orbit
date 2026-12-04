// The fake MCP client for the J2 journey: an OAuth 2.0 + PKCE (S256)
// public client, the shape VS Code/Cursor/Claude present. The browser half
// is the journey itself (it drives the real consent page); this file owns
// the client-side cryptography, the authorize URL, and the token exchange
// + JSON-RPC calls against the app's own proxy endpoints — the same
// URLs `/.well-known/oauth-authorization-server` advertises.
//
// The calls negotiate compression exactly like real HTTP stacks do
// (undici asks for `gzip, deflate` by default) — the proxy must hand
// back a readable body under that contract (#227, the bug this journey
// found on #154); J2 also pins the ask explicitly.
import { createHash, randomBytes } from 'node:crypto';

/** A fresh PKCE pair — the verifier never leaves this process (only its
 *  S256 challenge travels to the server, exactly as with a real client). */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/** The authorization request URL a real client opens in the browser. */
export function authorizeUrl(
  app: string,
  input: {
    clientId: string;
    redirectUri: string;
    challenge: string;
    state: string;
  },
): string {
  const url = new URL('/mcp/authorize', app);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', input.state);
  return url.toString();
}

export type TokenResponse =
  | { ok: true; accessToken: string; tokenType: string }
  | { ok: false; error: string; description: string; status: number; raw: string };

/** POST /api/mcp/token — the authorization_code + PKCE exchange (RFC 6749
 *  form encoding; the app proxy forwards it to the edge function). */
export async function exchangeCode(
  app: string,
  input: { code: string; verifier: string; clientId: string; redirectUri: string },
): Promise<TokenResponse> {
  const res = await fetch(new URL('/api/mcp/token', app), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.verifier,
      client_id: input.clientId,
      redirect_uri: input.redirectUri,
    }),
  });
  const raw = await res.text();
  let body: {
    access_token?: string;
    token_type?: string;
    error?: string;
    error_description?: string;
  } = {};
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    // Non-JSON (a proxy error page): reported raw by the caller.
  }
  if (!res.ok || !body.access_token) {
    return {
      ok: false,
      error: body.error ?? `http_${res.status}`,
      description: body.error_description ?? '',
      status: res.status,
      raw: raw.slice(0, 200),
    };
  }
  return { ok: true, accessToken: body.access_token, tokenType: body.token_type ?? 'Bearer' };
}

/** One MCP JSON-RPC call over streamable HTTP — the server is stateless,
 *  every POST carries its own Bearer token. `acceptEncoding` pins the
 *  compression ask (J2 exercises the exact negotiation that broke #227);
 *  left out, undici negotiates its default like any real client. */
export async function mcpCall<T = unknown>(
  app: string,
  accessToken: string,
  method: string,
  params: Record<string, unknown> = {},
  acceptEncoding?: string,
): Promise<T> {
  const res = await fetch(new URL('/api/mcp', app), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
      ...(acceptEncoding ? { 'accept-encoding': acceptEncoding } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = (await res.json().catch(() => null)) as {
    result?: T;
    error?: { message: string };
  } | null;
  if (body?.error) throw new Error(`MCP ${method} failed: ${body.error.message}`);
  if (!res.ok || !body?.result) throw new Error(`MCP ${method} returned no result (${res.status})`);
  return body.result;
}
