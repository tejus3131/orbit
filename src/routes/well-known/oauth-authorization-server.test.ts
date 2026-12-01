import { describe, expect, it } from 'vitest';
import type { APIEvent } from 'filesystem-routing/api';
import { GET } from './oauth-authorization-server';

describe('/.well-known/oauth-authorization-server', () => {
  it('serves RFC 8414 metadata built from the request origin', async () => {
    const request = new Request(
      'https://preview.orbit.example/.well-known/oauth-authorization-server',
    );
    const res = (await GET({ request } as APIEvent)) as Response;
    const body = (await res.json()) as Record<string, unknown>;

    expect(body).toMatchObject({
      issuer: 'https://preview.orbit.example',
      authorization_endpoint: 'https://preview.orbit.example/mcp/authorize',
      token_endpoint: 'https://preview.orbit.example/api/mcp/token',
      registration_endpoint: 'https://preview.orbit.example/api/mcp/register',
      // Strict clients (the MCP SDK) require response_types_supported.
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true,
    });
    // The RFC 7591 client-metadata names must not leak into server metadata.
    expect(body).not.toHaveProperty('response_types');
    expect(body).not.toHaveProperty('code_challenge_methods');
  });
});
