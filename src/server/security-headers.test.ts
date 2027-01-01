// @vitest-environment node
// The security-header middleware's contract (docs/standards/security.md):
// every response gets the baseline, pages also get the framing guards and
// both CSPs, JSON surfaces don't, and the report-only policy names exactly
// the sources the app loads from.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createRequestEvent } from '@solidjs/web';
import type { StartRequestEvent } from '@solidjs/vite-plugin';

import { NO_FLASH_SCRIPT } from '../lib/no-flash-script';
import {
  ENFORCED_CSP,
  isDocumentPath,
  noFlashScriptHash,
  reportOnlyCsp,
  securityHeaders,
} from './security-headers';

const SUPABASE_URL = 'https://abcdefgh.supabase.co';
let savedUrl: string | undefined;

beforeEach(() => {
  savedUrl = process.env.SUPABASE_URL;
  process.env.SUPABASE_URL = SUPABASE_URL;
});
afterEach(() => {
  if (savedUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = savedUrl;
});

async function run(path: string) {
  const event = createRequestEvent(
    new Request(`https://orbit.test${path}`),
  ) as unknown as StartRequestEvent;
  await securityHeaders(event, async () => new Response('<!doctype html>', { status: 200 }));
  return event;
}

/** Parse a CSP header into directive → sources. */
function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split(';').map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name!, sources];
    }),
  );
}

describe('securityHeaders middleware', () => {
  it('sets every header on an HTML page', async () => {
    const event = await run('/w/123');
    const h = event.response.headers;
    expect(h.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect(h.get('X-Content-Type-Options')).toBe('nosniff');
    expect(h.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(h.get('X-Frame-Options')).toBe('DENY');
    expect(h.get('Permissions-Policy')).toBe(
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );
    expect(h.get('Content-Security-Policy')).toBe(ENFORCED_CSP);
    expect(h.get('Content-Security-Policy-Report-Only')).toContain("frame-ancestors 'none'");
  });

  it('points both report channels of the report-only policy at the sink', async () => {
    // card #219: report-uri (legacy) + report-to (Reporting API) name the
    // same endpoint, and Reporting-Endpoints declares the name — without
    // that header browsers ignore report-to.
    const event = await run('/');
    const h = event.response.headers;
    expect(h.get('Reporting-Endpoints')).toBe('csp="/api/csp-report"');
    const csp = directives(h.get('Content-Security-Policy-Report-Only') ?? '');
    expect(csp.get('report-uri')).toEqual(['/api/csp-report']);
    expect(csp.get('report-to')).toEqual(['csp']);
  });

  it('blocks framing of the MCP consent page', async () => {
    const event = await run('/mcp/authorize?client_id=x&redirect_uri=http://127.0.0.1:1/cb');
    const h = event.response.headers;
    expect(h.get('X-Frame-Options')).toBe('DENY');
    const enforced = directives(h.get('Content-Security-Policy') ?? '');
    expect(enforced.get('frame-ancestors')).toEqual(["'none'"]);
  });

  it('threads a fresh script nonce into the render and the policy', async () => {
    const a = await run('/');
    const b = await run('/');
    const nonce = (a.nonce as { script: string; style: false }).script;
    expect(a.nonce).toEqual({ script: expect.any(String), style: false });
    expect(nonce).not.toBe((b.nonce as { script: string }).script);
    const csp = directives(a.response.headers.get('Content-Security-Policy-Report-Only') ?? '');
    expect(csp.get('script-src')).toContain(`'nonce-${nonce}'`);
  });

  it('keeps the document headers off JSON surfaces', async () => {
    for (const path of ['/api/mcp', '/.well-known/oauth-authorization-server', '/ingest/e']) {
      const event = await run(path);
      const h = event.response.headers;
      expect(h.get('X-Content-Type-Options')).toBe('nosniff');
      expect(h.get('Strict-Transport-Security')).not.toBeNull();
      expect(h.get('Content-Security-Policy')).toBeNull();
      expect(h.get('Content-Security-Policy-Report-Only')).toBeNull();
      expect(h.get('Reporting-Endpoints')).toBeNull();
      expect(h.get('X-Frame-Options')).toBeNull();
      expect(event.nonce).toBeUndefined();
    }
  });

  it('classifies paths', () => {
    expect(isDocumentPath('/')).toBe(true);
    expect(isDocumentPath('/b/1')).toBe(true);
    expect(isDocumentPath('/api')).toBe(false);
    expect(isDocumentPath('/apiary')).toBe(true);
    expect(isDocumentPath('/.well-known/oauth-protected-resource/api/mcp')).toBe(false);
  });
});

describe('report-only policy', () => {
  it('hashes the exact inline theme script Document.tsx ships', async () => {
    const expected = `sha256-${createHash('sha256').update(NO_FLASH_SCRIPT).digest('base64')}`;
    expect(await noFlashScriptHash()).toBe(expected);
    const event = await run('/');
    const csp = directives(event.response.headers.get('Content-Security-Policy-Report-Only') ?? '');
    expect(csp.get('script-src')).toContain(`'${expected}'`);
  });

  it('lists the sources the app actually loads from', () => {
    const csp = directives(reportOnlyCsp('n0nce', ['sha256-abc']));
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('script-src')).toEqual(["'self'", "'nonce-n0nce'", "'sha256-abc'"]);
    expect(csp.get('script-src')).not.toContain("'unsafe-inline'");
    expect(csp.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(csp.get('img-src')).toEqual(["'self'", 'data:', 'blob:', 'https:']);
    expect(csp.get('font-src')).toEqual(["'self'"]);
    expect(csp.get('connect-src')).toEqual(["'self'", SUPABASE_URL, 'wss://abcdefgh.supabase.co']);
    expect(csp.get('frame-src')).toEqual([
      'blob:',
      SUPABASE_URL,
      'https://www.youtube.com',
      'https://player.vimeo.com',
    ]);
    expect(csp.get('worker-src')).toEqual(["'self'"]);
    expect(csp.get('manifest-src')).toEqual(["'self'"]);
    expect(csp.get('form-action')).toEqual([
      "'self'",
      SUPABASE_URL,
      'https://accounts.google.com',
      'https://github.com',
    ]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('report-uri')).toEqual(['/api/csp-report']);
    expect(csp.get('report-to')).toEqual(['csp']);
  });

  it('maps a local http Supabase to ws for realtime', () => {
    process.env.SUPABASE_URL = 'http://127.0.0.1:54321';
    const csp = directives(reportOnlyCsp('n', []));
    expect(csp.get('connect-src')).toEqual([
      "'self'",
      'http://127.0.0.1:54321',
      'ws://127.0.0.1:54321',
    ]);
  });
});
