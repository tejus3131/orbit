// RFC 9728 path-inserted protected-resource metadata for the `/api/mcp`
// resource: `/.well-known/oauth-protected-resource/api/mcp`. MCP clients
// (2025-06-18+) try this before the root form when a 401 has no
// WWW-Authenticate header. See ../index.ts.
import type { APIHandler } from 'filesystem-routing/api';
import { forwardMcp } from '../../../../server/mcp-proxy';

export const GET: APIHandler = (event) =>
  forwardMcp(event, '/.well-known/oauth-protected-resource');
