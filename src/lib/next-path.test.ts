// The return-path validator's contract: same-origin PATHS only. Every
// open-redirect shape (protocol-relative, absolute URL, scheme, encoded
// backslash, control characters) collapses to null; ordinary app paths
// (including ones with query strings and hashes) survive intact.
import { describe, expect, it } from 'vitest';

import { safeNext, signInHref } from './next-path';

describe('safeNext', () => {
  it('accepts ordinary same-origin paths', () => {
    expect(safeNext('/')).toBe('/');
    expect(safeNext('/b/abc123')).toBe('/b/abc123');
    expect(safeNext('/invite/tok_1')).toBe('/invite/tok_1');
    expect(safeNext('/w/1?tab=boards#lists')).toBe('/w/1?tab=boards#lists');
  });

  it('trims surrounding whitespace', () => {
    expect(safeNext('  /b/1  ')).toBe('/b/1');
  });

  it('rejects protocol-relative hosts', () => {
    expect(safeNext('//evil.test')).toBeNull();
    expect(safeNext('//evil.test/path')).toBeNull();
  });

  it('rejects absolute URLs and other schemes', () => {
    expect(safeNext('https://evil.test')).toBeNull();
    expect(safeNext('http://evil.test/path')).toBeNull();
    expect(safeNext('javascript:alert(1)')).toBeNull();
    expect(safeNext('data:text/html,x')).toBeNull();
    expect(safeNext('mailto:a@b.c')).toBeNull();
  });

  it('rejects backslash tricks that some servers normalize to slashes', () => {
    expect(safeNext('/\\evil.test')).toBeNull();
    expect(safeNext('/b/1\\..\\..')).toBeNull();
  });

  it('rejects control characters inside the path (trailing whitespace is trimmed)', () => {
    expect(safeNext('/b/1\r\nSet-Cookie: x=1')).toBeNull();
    expect(safeNext('/b/\t1')).toBeNull();
  });

  it('rejects non-strings, empties, and oversized values', () => {
    expect(safeNext(null)).toBeNull();
    expect(safeNext(undefined)).toBeNull();
    expect(safeNext(42)).toBeNull();
    expect(safeNext('')).toBeNull();
    expect(safeNext('   ')).toBeNull();
    expect(safeNext(`/${'a'.repeat(2048)}`)).toBeNull();
  });

  it('rejects values that do not start with a slash', () => {
    expect(safeNext('b/1')).toBeNull();
    expect(safeNext('./b/1')).toBeNull();
  });
});

// A realistic MCP consent URL: every parameter a client sends, URL-encoded
// as the browser receives it. Padded to ~1 KB (long state + resource are
// common — some harnesses pack JSON into `state`).
function authorizePath(stateLength: number): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: 'mcp_client_7f3c2a1e-9b4d-4c8e-a2f1-0d6e5b9c8a7f',
    redirect_uri: 'https://claude.ai/api/mcp/auth_callback?source=connector&workspace=abc',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    scope: 'boards:read cards:write chat:read profile:read inbox:read',
    resource: 'https://orbit.example/functions/v1/mcp',
    state: 's'.repeat(stateLength),
  });
  return `/mcp/authorize?${params.toString()}`;
}

describe('safeNext length limits', () => {
  it('keeps a realistic ~1 KB authorize path intact', () => {
    const path = authorizePath(600);
    expect(path.length).toBeGreaterThan(1000);
    expect(safeNext(path)).toBe(path);
  });

  it('collapses a path over the raw cap', () => {
    expect(safeNext(authorizePath(2048))).toBeNull();
  });

  it('collapses a path whose cookie-encoded form would overflow', () => {
    // Under the raw cap, but every `/` triples once the cookie encodes it.
    expect(safeNext(`/${'a/'.repeat(600)}`)).not.toBeNull(); // 1.2 KB → 2.4 KB encoded
    expect(safeNext(`/${'a/'.repeat(900)}`)).toBeNull(); // 1.8 KB → 3.6 KB encoded
  });

  it('still rejects hostile shapes regardless of length', () => {
    expect(safeNext(`//evil.test/${'a'.repeat(1000)}`)).toBeNull();
    expect(safeNext(`https://evil.test/${'a'.repeat(1000)}`)).toBeNull();
    expect(safeNext(`/${'a'.repeat(1000)}\\evil`)).toBeNull();
  });
});

describe('signInHref', () => {
  it('carries the encoded return path', () => {
    const path = authorizePath(16);
    const href = signInHref(path);
    expect(href.startsWith('/sign-in?next=')).toBe(true);
    expect(new URL(href, 'https://o.test').searchParams.get('next')).toBe(path);
  });

  it('drops a home or unsafe return path', () => {
    expect(signInHref('/')).toBe('/sign-in');
    expect(signInHref('//evil.test')).toBe('/sign-in');
  });
});
