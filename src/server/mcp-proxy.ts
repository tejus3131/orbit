// Shared forwarder for the MCP proxy routes
// (src/routes/api/mcp/index.ts and [...path].ts): streams the incoming
// request to the Supabase edge function verbatim and hands the upstream
// Response back so SSE never buffers — minus encoding headers the
// fetch runtime has already made stale (stripStaleEncodingHeaders).
import type { APIEvent } from 'filesystem-routing/api';
import { env } from 'virtual:solid-env/server';

import { runDetached } from './exceptions';
import { pushAgentNotices } from './notify';
import { currentTraceparent } from './telemetry';

// The keyed limits (0120) count the CALLER, but the edge function sees
// this proxy's fetches as coming from a Cloudflare egress address — so
// the proxy forwards the caller's platform-set address (Cloudflare's
// cf-connecting-ip) together with an HMAC of it under the project's
// secret key, the one value only the Worker and the edge function hold.
// The edge re-verifies before keying on it; whatever the client sent in
// these headers is replaced here first, and a deployment where the two
// halves hold different values simply falls back to the edge's own
// platform-appended address hop.
const CLIENT_IP_HEADER = 'x-orbit-client-ip';
const CLIENT_IP_MAC_HEADER = 'x-orbit-client-ip-mac';

async function hmacSha256Hex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Forwards the request to `<SUPABASE_URL>/functions/v1/mcp/<suffix>`. */
export async function forwardMcp(event: APIEvent, suffix: string): Promise<Response> {
  const incoming = new URL(event.request.url);
  const upstream = `${env.SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/mcp${suffix}${incoming.search}`;
  // `new Request(dest, event.request)` carries method, headers and the
  // body stream over and points Host at the upstream origin; a
  // constructed Request's headers stay writable, so the client-address
  // pair is set (or cleared) on it — never passed through from the
  // client.
  const request = new Request(upstream, event.request);
  // The function runs near its caller by default. One tool call asks the
  // database four times in a row, so what counts is being near the database:
  // from Mumbai to Tokyo each question cost 160 ms.
  if (env.SUPABASE_REGION) request.headers.set('x-region', env.SUPABASE_REGION);
  const trace = currentTraceparent();
  if (trace) request.headers.set('traceparent', trace);
  else request.headers.delete('traceparent');
  const callerIp = event.request.headers.get('cf-connecting-ip');
  request.headers.delete(CLIENT_IP_HEADER);
  request.headers.delete(CLIENT_IP_MAC_HEADER);
  if (callerIp) {
    request.headers.set(CLIENT_IP_HEADER, callerIp);
    request.headers.set(
      CLIENT_IP_MAC_HEADER,
      await hmacSha256Hex(env.SUPABASE_SECRET_KEY, callerIp),
    );
  }
  const response = await fetch(request);
  // The agent's change is saved by now; it does not wait for the push.
  if (event.request.method === 'POST' && suffix === '' && response.ok) {
    await runDetached(pushAgentNotices());
  }
  return stripStaleEncodingHeaders(response);
}

// fetch() transparently decodes these codings before the body is served
// onward — undici (the Node server) eagerly, workerd by the first byte
// of the returned stream — but keeps the upstream's
// `content-encoding`/`content-length` on the Response, stale the moment
// the decoded body is what's served. Left in place, any client that
// negotiated compression (undici, real MCP clients) gunzips plain bytes
// and fails (#227; the #154 e2e journey hit it on the Node proxy).
const FETCH_DECODED_ENCODINGS = new Set(['gzip', 'deflate', 'br']);

function stripStaleEncodingHeaders(response: Response): Response {
  const codings = (response.headers.get('content-encoding') ?? '')
    .split(',')
    .map((coding) => coding.trim().toLowerCase())
    .filter(Boolean);
  // Nothing was decoded — identity, no body, or a coding fetch doesn't
  // decode (those keep their real encoding headers, and the null-body
  // guard also keeps no-body statuses out of `new Response(body, …)`) —
  // so the upstream Response is already honest.
  if (
    codings.length === 0 ||
    !codings.every((coding) => FETCH_DECODED_ENCODINGS.has(coding)) ||
    response.body === null
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  // The decoded body itself streams through untouched — SSE never buffers.
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
