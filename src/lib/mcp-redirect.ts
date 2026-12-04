// What counts as a safe OAuth redirect URI for an MCP client — shared by
// the consent flow (mcp-auth.ts). The edge function's registration
// endpoint (supabase/functions/mcp/oauth.ts, safeRedirectUri) mirrors
// this rule; keep the two in step.
//
// Allowed, per RFC 8252 (OAuth for native apps) and what real harnesses
// register:
// - https:// anywhere (Claude.ai/Desktop, ChatGPT, vscode.dev, Cursor cloud)
// - http:// on a loopback host only, any port (Claude Code, VS Code, Cursor
//   CLI, MCP Inspector)
// - private-use URI schemes of native apps (Cursor's
//   cursor://anysphere.cursor-mcp/oauth/callback, vscode://, windsurf://…)
//
// Rejected: anything a browser would execute or that reads/writes local
// state (javascript:, data:, file:, blob: …), plain http on a real host,
// fragments (RFC 6749 §3.1.2) and embedded credentials.

/** Schemes that are never a native-app callback. */
const BLOCKED_SCHEMES = new Set([
  'javascript:',
  'data:',
  'file:',
  'blob:',
  'vbscript:',
  'about:',
  'filesystem:',
  'ftp:',
  'ws:',
  'wss:',
  'mailto:',
  'tel:',
  'sms:',
  'intent:',
  'chrome:',
  'chrome-extension:',
  'view-source:',
]);

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isLoopbackRedirect(uri: string): boolean {
  try {
    const url = new URL(uri);
    return url.protocol === 'http:' && LOOPBACK.has(url.hostname);
  } catch {
    return false;
  }
}

export function isSafeRedirectUri(uri: string): boolean {
  if (typeof uri !== 'string' || uri.length === 0 || uri.length > 512) return false;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === 'https:') return url.hostname.length > 0;
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname);
  // Private-use scheme: a plain RFC 3986 scheme, not on the blocklist.
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !BLOCKED_SCHEMES.has(url.protocol);
}
