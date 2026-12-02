// @vitest-environment node
// The MCP proxy's response-header contract (#227): fetch() hands back a
// DECODED body but keeps the upstream's encoding headers, so a gzipped
// upstream leaves `content-encoding: gzip` and `content-length` (the
// COMPRESSED size) on the Response — forwarded as-is, any client that
// negotiated compression tries to gunzip the decoded bytes and fails
// ("incorrect header check"). The stale pair must be dropped; identity
// upstreams and codings fetch doesn't decode stream through untouched.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import { createRequestEvent } from '@solidjs/web';
import type { APIEvent } from 'filesystem-routing/api';

import { forwardMcp } from './mcp-proxy';

const SUPABASE_URL = 'https://abcdefgh.supabase.co';
let savedUrl: string | undefined;

beforeEach(() => {
  savedUrl = process.env.SUPABASE_URL;
  process.env.SUPABASE_URL = SUPABASE_URL;
});
afterEach(() => {
  if (savedUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = savedUrl;
  vi.unstubAllGlobals();
});

/** A POST to the app's own endpoint, as the API routes hand it over. */
function apiEvent(path: string): APIEvent {
  return createRequestEvent(
    new Request(`https://orbit.test${path}`, { method: 'POST', body: '{}' }),
  ) as unknown as APIEvent;
}

describe('forwardMcp response headers', () => {
  it('drops the stale encoding headers a gzip upstream leaves behind', async () => {
    const json = JSON.stringify({ jsonrpc: '2.0', result: { serverInfo: { name: 'orbit' } } });
    // What fetch actually hands the proxy after decoding: the PLAIN body
    // with the wire's headers still claiming gzip and its compressed size.
    const gzipped = gzipSync(json);
    let seen: Request | undefined;
    vi.stubGlobal('fetch', async (request: Request) => {
      seen = request;
      return new Response(json, {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'content-encoding': 'gzip',
          'content-length': String(gzipped.byteLength),
        },
      });
    });

    const res = await forwardMcp(apiEvent('/api/mcp?probe=1'), '');

    // The forward itself is unchanged: upstream URL, query and all.
    expect(seen?.url).toBe(`${SUPABASE_URL}/functions/v1/mcp?probe=1`);
    expect(seen?.method).toBe('POST');
    // The stale pair is gone; everything else survived the hop.
    expect(res.headers.get('content-encoding')).toBeNull();
    expect(res.headers.get('content-length')).toBeNull();
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(res.status).toBe(200);
    // And the body is readable as-is — no gunzip required.
    expect(JSON.parse(await res.text())).toMatchObject({
      result: { serverInfo: { name: 'orbit' } },
    });
  });

  it('streams an identity upstream through untouched', async () => {
    const json = JSON.stringify({ jsonrpc: '2.0', result: { tools: [] } });
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(json, {
          status: 200,
          headers: { 'content-type': 'application/json', 'content-length': String(json.length) },
        }),
    );

    const res = await forwardMcp(apiEvent('/api/mcp'), '/token');

    // Nothing was decoded, so nothing is stale: content-length still
    // describes the body and stays (a missing length would be fine too,
    // but the untouched pass-through is the contract).
    expect(res.headers.get('content-encoding')).toBeNull();
    expect(res.headers.get('content-length')).toBe(String(json.length));
    expect(JSON.parse(await res.text())).toMatchObject({ result: { tools: [] } });
  });

  it('keeps the encoding header for codings fetch does not decode', async () => {
    // A coding outside fetch's decode set means the body arrives still
    // encoded — its header must ride along or the client would read
    // garbage as plain text.
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(new Uint8Array([0x1f, 0x9d, 0x00, 0x08]), {
          status: 200,
          headers: { 'content-type': 'application/json', 'content-encoding': 'zstd' },
        }),
    );

    const res = await forwardMcp(apiEvent('/api/mcp'), '/token');

    expect(res.headers.get('content-encoding')).toBe('zstd');
  });
});
