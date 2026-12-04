// Shared helpers used by both the HTTP entry (./http.ts) and the OAuth
// routes (./oauth.ts): the CORS header set, the JSON response builder,
// and the SHA-256 hex digest.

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
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate',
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
