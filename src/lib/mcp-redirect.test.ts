import { describe, expect, it } from 'vitest';
import { isLoopbackRedirect, isSafeRedirectUri } from './mcp-redirect';

describe('isSafeRedirectUri', () => {
  it.each([
    // Claude Code / VS Code / Cursor CLI / MCP Inspector: loopback, any port
    'http://localhost:8787/callback',
    'http://127.0.0.1:33418/',
    'http://[::1]:6274/oauth/callback',
    // Hosted clients
    'https://claude.ai/api/mcp/auth_callback',
    'https://vscode.dev/redirect',
    'https://chatgpt.com/connector_platform_oauth_redirect',
    'https://www.cursor.com/agents/mcp/oauth/callback',
    // Native-app private-use schemes (RFC 8252)
    'cursor://anysphere.cursor-mcp/oauth/callback',
    'vscode://vscode.github-authentication/did-authenticate',
    'com.example.app:/oauth2redirect',
  ])('accepts %s', (uri) => {
    expect(isSafeRedirectUri(uri)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///etc/passwd',
    'blob:https://evil.example/x',
    'http://evil.example/callback',
    'https://evil.example/cb#frag',
    'https://user:pass@evil.example/cb',
    'not a url',
    '',
    `https://example.com/${'a'.repeat(600)}`,
  ])('rejects %s', (uri) => {
    expect(isSafeRedirectUri(uri)).toBe(false);
  });
});

describe('isLoopbackRedirect', () => {
  it('is true only for http loopback', () => {
    expect(isLoopbackRedirect('http://127.0.0.1:1234/cb')).toBe(true);
    expect(isLoopbackRedirect('https://localhost/cb')).toBe(false);
    expect(isLoopbackRedirect('cursor://anysphere.cursor-mcp/oauth/callback')).toBe(false);
  });
});
