// Orbit MCP server — Supabase Edge Function.
//
// Speaks the Model Context Protocol over the streamable HTTP transport:
// every request is a JSON-RPC 2.0 message POSTed to this endpoint, and
// every response is plain JSON (no server-initiated streams needed, so the
// SSE half of the transport stays unused). Any MCP client — Claude Desktop,
// Cursor, a custom harness — connects with the URL plus a personal access
// token created on the Orbit profile page:
//
//   { "mcpServers": { "orbit": {
//     "url": "https://<project>.supabase.co/functions/v1/mcp",
//     "headers": { "Authorization": "Bearer orb_..." } } } }
//
// Auth: Bearer PAT → sha256 → api_tokens.token_hash (the plaintext is
// never stored). Every operation runs through public.mcp_exec, which
// becomes the token's user and executes under the app's RLS — an MCP
// client can do exactly what the web app could, and nothing more.
//
// Deploy: supabase functions deploy mcp --no-verify-jwt
//
// Brand strings: this bundle cannot import `src/`, so the user-facing
// brand facts live in ./brand.json next to this file (deployed with it)
// and a parity test (src/lib/brand.test.ts) pins it to src/lib/brand.ts.
// A rebrand edits both files — the test fails if they drift.
//
// This entry is wiring only (card #137): the HTTP entry and JSON-RPC
// dispatch live in ./http.ts, the tool registry in ./tools.ts (+
// per-domain slices in ./tools/), OAuth in ./oauth.ts, rate limiting in
// ./ratelimit.ts, telemetry in ./telemetry.ts, and the shared helpers
// in ./helpers.ts. The deploy bundles the function from this entry,
// following every relative import.
import { serveMcp } from './http.ts';

Deno.serve(serveMcp);
