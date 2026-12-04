// @vitest-environment node
// The CSP report sink's contract (card #219, docs/standards/security.md):
// only the two report content types are parsed, the body/entry/log caps
// hold, malformed input never throws, every answer is 204 — and the
// acceptance the allow-list exists for: nothing from a report's URLs
// (query, fragment, path id), nor the sample or user agent, ever reaches
// a log line.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CSP_REPORT_PATH } from '../../server/security-headers';

// The sink keeps per-isolate state (the log budget). A fresh module per
// test keeps that budget — and test order — out of the assertions.
async function post(contentType: string, body: string): Promise<Response> {
  const { POST } = await import('./csp-report');
  const event = {
    request: new Request(`https://orbit.test${CSP_REPORT_PATH}`, {
      method: 'POST',
      headers: { 'content-type': contentType },
      body,
    }),
  };
  return (await POST(event as never)) as Response;
}

// The spy handle, taken once per test: the assertions read it from
// here, not off `console.warn` — only the loggers touch the console
// (no-console has no test exemption), and a mocked sink is still the
// thing being inspected, not a console call.
let warn: ReturnType<typeof vi.fn>;

/** The violation lines serverLog printed, parsed. */
function warnLines(): Record<string, unknown>[] {
  return warn.mock.calls.map((call) => JSON.parse(call[0] as string));
}

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/csp-report', () => {
  it('logs a legacy report as one allow-listed line and answers 204', async () => {
    const response = await post(
      'application/csp-report',
      JSON.stringify({
        'csp-report': {
          'document-uri': 'https://orbit.test/b/1f0e5c3a?token=secret-token',
          'effective-directive': 'script-src-elem',
          'violated-directive': 'script-src-elem',
          'blocked-uri': 'https://evil.example/x.js?k=v',
          'original-policy': "default-src 'self'",
          'status-code': 200,
        },
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const lines = warnLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'warn',
      code: 'csp_violation',
      route: 'board', // the pattern — never the raw path with its id
      directive: 'script-src-elem',
      blocked: 'https://evil.example', // the origin — never the URL
    });
    const raw = JSON.stringify(lines[0]);
    expect(raw).not.toContain('secret-token');
    expect(raw).not.toContain('1f0e5c3a');
    expect(raw).not.toContain('x.js');
    expect(raw).not.toContain('k=v');
    expect(raw).not.toContain('original-policy'); // the policy never travels
  });

  it('never lets a query, fragment or path id reach the line', async () => {
    await post(
      'application/csp-report',
      JSON.stringify({
        'csp-report': {
          'document-uri': 'https://orbit.test/invite/invite-code-123#frag-secret',
          'effective-directive': 'img-src',
          'blocked-uri': 'https://cdn.example/invite/invite-code-123?token=tok-abc',
        },
      }),
    );
    const raw = JSON.stringify(warnLines());
    expect(warnLines()).toHaveLength(1);
    expect(warnLines()[0]).toMatchObject({ route: 'invite', blocked: 'https://cdn.example' });
    expect(raw).not.toContain('invite-code-123');
    expect(raw).not.toContain('frag-secret');
    expect(raw).not.toContain('tok-abc');
  });

  it('logs one line per csp-violation in a Reporting-API batch', async () => {
    const response = await post(
      'application/reports+json',
      JSON.stringify([
        {
          type: 'csp-violation',
          url: 'https://orbit.test/search?q=x',
          user_agent: 'SecretAgent/1.0 (user-agent-secret)',
          body: {
            documentURL: 'https://orbit.test/search?q=x',
            effectiveDirective: 'connect-src',
            blockedURL: 'inline',
            sample: 'alert("sample-secret")',
            sourceFile: 'https://orbit.test/source-secret.js',
          },
        },
        { type: 'deprecation', body: {} }, // not a CSP report: ignored
        {
          type: 'csp-violation',
          body: {
            documentURL: 'https://orbit.test/',
            violatedDirective: 'style-src',
            blockedURL: 'https://fonts.example/f.woff2',
          },
        },
      ]),
    );
    expect(response.status).toBe(204);
    const lines = warnLines();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      route: 'search',
      directive: 'connect-src',
      blocked: 'inline',
    });
    expect(lines[1]).toMatchObject({
      route: 'dashboard',
      directive: 'style-src', // violatedDirective, when effective is absent
      blocked: 'https://fonts.example',
    });
    const raw = JSON.stringify(lines);
    expect(raw).not.toContain('sample-secret');
    expect(raw).not.toContain('source-secret');
    expect(raw).not.toContain('user-agent-secret');
  });

  it('drops bodies that are not one of the two report content types, unread', async () => {
    for (const contentType of ['text/plain', 'application/json']) {
      const response = await post(contentType, JSON.stringify({ hello: 'world' }));
      expect(response.status).toBe(204);
    }
    expect(warnLines()).toHaveLength(0);
  });

  it('answers 204 to malformed input without throwing or logging', async () => {
    for (const body of ['not json{', '', '[]', 'null']) {
      const response = await post('application/csp-report', body);
      expect(response.status).toBe(204);
    }
    const response = await post('application/reports+json', '{"a":1}');
    expect(response.status).toBe(204);
    expect(warnLines()).toHaveLength(0);
  });

  it('drops a body over the size cap before parsing it', async () => {
    const report = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://orbit.test/',
        'effective-directive': 'img-src',
        'blocked-uri': 'inline',
      },
    });
    const response = await post('application/csp-report', `${report}${'x'.repeat(64 * 1024)}`);
    expect(response.status).toBe(204);
    expect(warnLines()).toHaveLength(0);
  });

  it('caps how many entries one request may log', async () => {
    // MAX_REPORTS_PER_REQUEST is 3: the rest of the batch is dropped.
    const batch = Array.from({ length: 10 }, () => ({
      type: 'csp-violation',
      body: {
        documentURL: 'https://orbit.test/',
        effectiveDirective: 'img-src',
        blockedURL: 'inline',
      },
    }));
    const response = await post('application/reports+json', JSON.stringify(batch));
    expect(response.status).toBe(204);
    expect(warnLines()).toHaveLength(3);
  });

  it('caps lines per isolate window and still answers 204 past it', async () => {
    // MAX_LINES_PER_WINDOW is 30 per minute: the flood drowns, the
    // endpoint does not.
    const body = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://orbit.test/',
        'effective-directive': 'img-src',
        'blocked-uri': 'inline',
      },
    });
    for (let i = 0; i < 40; i++) {
      const response = await post('application/csp-report', body);
      expect(response.status).toBe(204);
    }
    expect(warnLines()).toHaveLength(30);
  });
});
