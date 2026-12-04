// Shared forwarder for the MCP proxy routes
// (src/routes/api/mcp/index.ts and [...path].ts): streams the incoming
// request to the Supabase edge function verbatim and hands the upstream
// Response back so SSE never buffers — minus encoding headers the
// fetch runtime has already made stale (stripStaleEncodingHeaders).
import type { APIEvent } from 'filesystem-routing/api';
import { env } from 'virtual:solid-env/server';

/** Forwards the request to `<SUPABASE_URL>/functions/v1/mcp/<suffix>`. */
export function forwardMcp(event: APIEvent, suffix: string): Promise<Response> {
  const incoming = new URL(event.request.url);
  const upstream = `${env.SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/mcp${suffix}${incoming.search}`;
  // `new Request(dest, event.request)` carries method, headers and the
  // body stream over and points Host at the upstream origin.
  return fetch(new Request(upstream, event.request)).then(stripStaleEncodingHeaders);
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
