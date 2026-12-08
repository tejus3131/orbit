// Unit tests for scripts/smoke-deployed.mjs (card #161) — the post-deploy
// smoke's judgement logic: verdict classification (match / deterministic
// mismatch / propagation-retry) and every marker, pinned against the
// REAL response shapes the surfaces serve (the app routes' documents,
// the MCP edge function's discovery and refusal bodies — mirrored from
// src/routes/well-known/*, src/routes/api/mcp/*, supabase/functions/mcp).
import { describe, expect, it } from 'vitest';
import { CHECKS, verdictFor } from './smoke-deployed.mjs';

const byPath = (path) => CHECKS.find((c) => c.path === path);

// The app route's real document (src/routes/well-known/oauth-authorization-server.ts).
const AUTH_SERVER_BODY = JSON.stringify({
  issuer: 'https://orbit.tejusgupta.dev',
  authorization_endpoint: 'https://orbit.tejusgupta.dev/mcp/authorize',
  token_endpoint: 'https://orbit.tejusgupta.dev/api/mcp/token',
  registration_endpoint: 'https://orbit.tejusgupta.dev/api/mcp/register',
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  authorization_response_iss_parameter_supported: true,
});

// The edge function's real discovery document (oauthDiscovery) as the
// app's proxy serves it.
const PROTECTED_RESOURCE_BODY = JSON.stringify({
  resource: 'https://orbit.tejusgupta.dev/api/mcp',
  authorization_servers: ['https://orbit.tejusgupta.dev'],
});

// The edge function's real missing-token refusal.
const REFUSAL_BODY = JSON.stringify({
  jsonrpc: '2.0',
  error: {
    code: -32001,
    message: 'Missing or malformed token. Pass "Authorization: Bearer orb_…"',
  },
});

describe('the probe list', () => {
  it('covers the app, asset, discovery and refusal surfaces', () => {
    const paths = CHECKS.map((c) => c.path);
    expect(paths).toEqual([
      '/_shell',
      '/sign-in',
      '/',
      '/_smoke-unknown',
      '/sw.js',
      '/manifest.webmanifest',
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/api/mcp',
      '/api/mcp',
    ]);
  });

  it('sends the Access pair only on human surfaces, never on MCP ones', () => {
    // The MCP proxy forwards request headers verbatim to Supabase, so
    // the pair must never ride a /.well-known/* or /api/mcp* probe.
    for (const check of CHECKS) {
      const mcpSurface =
        check.path.startsWith('/.well-known/') || check.path.startsWith('/api/mcp');
      expect(check.access).toBe(!mcpSurface);
    }
  });

  it('marks only the proxied MCP checks as propagation-retryable on 404', () => {
    expect(CHECKS.filter((c) => c.retryOn404).map((c) => c.path)).toEqual([
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/api/mcp',
      '/api/mcp',
    ]);
  });

  it('sends a JSON-RPC initialize body on the unauthenticated call', () => {
    const post = byPath('/api/mcp');
    expect(post.method).toBe('POST');
    expect(JSON.parse(post.body).method).toBe('initialize');
  });
});

describe('verdictFor — matching probes', () => {
  it('passes the pages, assets, discovery documents and the refusal', () => {
    const shell = byPath('/_shell');
    expect(
      verdictFor(shell, 200, '<head><title data-dh="title" data-dhf="Orbit">Orbit</title></head>'),
    ).toEqual({ ok: true, retry: false, reason: '' });
    expect(
      verdictFor(byPath('/_smoke-unknown'), 404, '<title>Page not found - Orbit</title>'),
    ).toEqual({
      ok: true,
      retry: false,
      reason: '',
    });
    expect(verdictFor(byPath('/sw.js'), 200, 'const SHELL_CACHE = `orbit-shell-x`;')).toEqual({
      ok: true,
      retry: false,
      reason: '',
    });
    expect(
      verdictFor(byPath('/manifest.webmanifest'), 200, '{"name":"Orbit","start_url":"/home"}'),
    ).toEqual({
      ok: true,
      retry: false,
      reason: '',
    });
    expect(
      verdictFor(byPath('/.well-known/oauth-authorization-server'), 200, AUTH_SERVER_BODY),
    ).toEqual({
      ok: true,
      retry: false,
      reason: '',
    });
    expect(
      verdictFor(byPath('/.well-known/oauth-protected-resource'), 200, PROTECTED_RESOURCE_BODY),
    ).toEqual({
      ok: true,
      retry: false,
      reason: '',
    });
    expect(verdictFor(byPath('/api/mcp'), 401, REFUSAL_BODY)).toEqual({
      ok: true,
      retry: false,
      reason: '',
    });
  });

  it('accepts any origin form in the metadata endpoints', () => {
    const doc = JSON.stringify({
      issuer: 'https://preview.orbit.tejusgupta.dev',
      authorization_endpoint: 'https://preview.orbit.tejusgupta.dev/mcp/authorize',
      token_endpoint: 'https://preview.orbit.tejusgupta.dev/api/mcp/token',
      registration_endpoint: 'https://preview.orbit.tejusgupta.dev/api/mcp/register',
    });
    expect(verdictFor(byPath('/.well-known/oauth-authorization-server'), 200, doc).ok).toBe(true);
    expect(
      verdictFor(
        byPath('/.well-known/oauth-protected-resource'),
        200,
        JSON.stringify({
          resource: 'https://preview.orbit.tejusgupta.dev/api/mcp',
          authorization_servers: ['https://preview.orbit.tejusgupta.dev'],
        }),
      ).ok,
    ).toBe(true);
  });
});

describe('verdictFor — deterministic mismatches (no retry)', () => {
  it('fails a wrong status immediately', () => {
    const v = verdictFor(byPath('/_smoke-unknown'), 200, '<title>Orbit</title>');
    expect(v.ok).toBe(false);
    expect(v.retry).toBe(false);
  });

  it('names a redirect as the Access gate or a misroute', () => {
    const v = verdictFor(byPath('/sign-in'), 302, '');
    expect(v.retry).toBe(false);
    expect(v.reason).toContain('redirect');
    expect(v.reason).toContain('302');
  });

  it('names a 403 as the refused service token', () => {
    const v = verdictFor(byPath('/_shell'), 403, '');
    expect(v.retry).toBe(false);
    expect(v.reason).toContain('403');
  });

  it('fails a matching status whose marker is missing', () => {
    const v = verdictFor(byPath('/sign-in'), 200, '<title>Orbit</title>');
    expect(v.ok).toBe(false);
    expect(v.retry).toBe(false);
    expect(v.reason).toContain('Sign in - Orbit');
  });

  it('fails a 200 whose body is not the expected JSON', () => {
    const v = verdictFor(byPath('/manifest.webmanifest'), 200, '{"name":"Orbit"}');
    expect(v.ok).toBe(false);
    expect(v.retry).toBe(false);
    expect(v.reason).toContain('start_url');
  });

  it('fails a 401 whose refusal is not the -32001 wire code', () => {
    const v = verdictFor(byPath('/api/mcp'), 401, '{"error":{"code":-1}}');
    expect(v.ok).toBe(false);
    expect(v.retry).toBe(false);
    expect(v.reason).toContain('-32001');
  });
});

describe('verdictFor — propagation-shaped failures (retry)', () => {
  it('retries a network-level failure', () => {
    const v = verdictFor(byPath('/'), null, '');
    expect(v).toEqual({ ok: false, retry: true, reason: 'no response (network error or timeout)' });
  });

  it.each([408, 425, 429, 500, 502, 503, 521, 530])('retries a %d', (status) => {
    expect(verdictFor(byPath('/'), status, '').retry).toBe(true);
  });

  it('retries a 404 only on the proxied MCP checks', () => {
    const mcp = byPath('/api/mcp');
    expect(verdictFor(mcp, 404, '').retry).toBe(true);
    expect(verdictFor(mcp, 404, '').ok).toBe(false);
    expect(verdictFor(byPath('/sign-in'), 404, '').retry).toBe(false);
  });
});
