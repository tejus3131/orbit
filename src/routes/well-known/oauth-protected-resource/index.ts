// RFC 9728 protected-resource metadata at the ORIGIN ROOT
// (`/.well-known/oauth-protected-resource`) — the last-resort discovery
// URL MCP clients try when a 401 carries no WWW-Authenticate header.
// The sibling `api/mcp.ts` serves the path-inserted form clients try
// first. Both forward to the edge function, which owns the document
// (resource = MCP_PUBLIC_URL, authorization_servers = [APP_ORIGIN]), so
// there is exactly one copy of it.
import type { APIHandler } from 'filesystem-routing/api';
import { forwardMcp } from '../../../server/mcp-proxy';

export const GET: APIHandler = (event) =>
  forwardMcp(event, '/.well-known/oauth-protected-resource');
