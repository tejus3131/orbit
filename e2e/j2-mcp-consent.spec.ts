// J2: the MCP consent journey, driven by a fake OAuth client — the same
// flow VS Code/Cursor run. The client registers nothing (client_id is a
// presentation label; PKCE is the authentication), opens the consent
// page, is approved, exchanges the one-time code for a PAT over the app's
// proxy, and the minted token works against the MCP endpoint. The consent
// page's Deny path mints no code at all.
import { expect, test } from './support/test';

import { gotoHydrated } from './support/board';
import { authorizeUrl, exchangeCode, mcpCall, pkce } from './support/mcp-client';
import { authFile } from './support/seed';
import { sayYes } from './support/confirm';

test.use({ storageState: authFile('member') });

test('consent → code → token exchange → the minted PAT drives the MCP server', async ({ page }) => {
  const run = Date.now().toString(36);
  const app = 'http://localhost:3000';
  // A loopback callback, like a real local client — no host-confirm step.
  const redirectUri = `http://localhost:45123/callback`;
  const clientId = `e2e-client-${run}`;
  const state = `state-${run}`;
  const connectionName = `E2E client ${run}`;
  const { verifier, challenge } = pkce();

  // The fake client's local callback server: nothing listens on :45123 —
  // the journey plays it, capturing the redirect the consent page issues.
  await page.route(`${redirectUri}*`, (route) =>
    route.fulfill({ contentType: 'text/html', body: 'fake client callback' }),
  );

  await test.step('the consent page shows who is asking and what it gets', async () => {
    await gotoHydrated(page, authorizeUrl(app, { clientId, redirectUri, challenge, state }));
    await expect(page.getByRole('heading', { name: `${clientId} wants access` })).toBeVisible();
    // The safe default: read-only everywhere, writes opt-in.
    await expect(page.getByText('Everything (full power — not recommended)')).toBeVisible();
    await page.getByPlaceholder('e.g. VS Code').fill(connectionName);
  });

  let code = '';
  await test.step('Allow hands back a single-use code with state and iss intact', async () => {
    await page.getByRole('button', { name: 'Allow access' }).click();
    await page.waitForURL((url) => url.origin === 'http://localhost:45123');
    const url = new URL(page.url());
    code = url.searchParams.get('code') ?? '';
    expect(code, 'the callback carries a code').toMatch(/^mcp_[0-9a-f]{48}$/);
    // RFC 9207 (mix-up defence): the issuer rides along, and the client's
    // state comes back untouched.
    expect(url.searchParams.get('state')).toBe(state);
    expect(url.searchParams.get('iss')).toBe(app);
  });

  let accessToken = '';
  await test.step('the code exchanges once for a Bearer PAT', async () => {
    const exchanged = await exchangeCode(app, { code, verifier, clientId, redirectUri });
    expect(
      exchanged.ok,
      exchanged.ok ? '' : `${exchanged.error}: ${exchanged.description} (${exchanged.raw})`,
    ).toBe(true);
    if (exchanged.ok) {
      expect(exchanged.tokenType).toBe('Bearer');
      expect(exchanged.accessToken).toMatch(/^orb_[0-9a-f]{48}$/);
      accessToken = exchanged.accessToken;
    }
    // Single-use: the same code is dead the moment it is exchanged.
    const replay = await exchangeCode(app, { code, verifier, clientId, redirectUri });
    expect(replay.ok).toBe(false);
    if (!replay.ok) expect(replay.error).toBe('invalid_grant');
  });

  await test.step('the PAT speaks MCP: initialize, list tools, get_me', async () => {
    const init = await mcpCall<{ serverInfo: { name: string } }>(app, accessToken, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'e2e-client', version: '0.0.0' },
    });
    expect(init.serverInfo.name).toBe('orbit');
    const tools = await mcpCall<{ tools: { name: string }[] }>(app, accessToken, 'tools/list');
    const names = tools.tools.map((tool) => tool.name);
    expect(names).toContain('get_me');
    // The safe-default grant is read-only: get_me works, and it is Mia.
    const me = await mcpCall<{ content: { text: string }[] }>(app, accessToken, 'tools/call', {
      name: 'get_me',
      arguments: {},
    });
    expect(me.content[0]!.text).toContain('Mia Member');
  });

  await test.step('compressed responses stay readable (#227)', async () => {
    // The exact negotiation that used to break the proxy: fetch decodes
    // the gzipped upstream, and the proxy used to forward its stale
    // `content-encoding`/`content-length` with the decoded body, so any
    // client asking for compression got an undecodable response. Pinned
    // asks — and every other call in this journey, over undici's
    // default (`gzip, deflate`) — must get readable JSON-RPC back.
    const gz = await mcpCall<{ serverInfo: { name: string } }>(
      app,
      accessToken,
      'initialize',
      {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'e2e-gzip-client', version: '0.0.0' },
      },
      'gzip',
    );
    expect(gz.serverInfo.name).toBe('orbit');
    const negotiated = await mcpCall<{ tools: { name: string }[] }>(
      app,
      accessToken,
      'tools/list',
      {},
      'gzip, deflate, br',
    );
    expect(negotiated.tools.map((tool) => tool.name)).toContain('get_me');
  });

  await test.step('revoke kills the PAT server-side and the connection leaves the profile list without a reload', async () => {
    await gotoHydrated(page, '/home/agents');
    const row = page.getByRole('link', { name: new RegExp(`${connectionName}.*Manage`) });
    await expect(row).toBeVisible();
    await row.click();
    await expect(page.getByRole('heading', { name: connectionName })).toBeVisible();
    await page.getByRole('button', { name: 'Revoke this connection' }).click();
    await sayYes(page, 'Revoke connection');
    await expect(page).toHaveURL('/home/agents');

    // The durable proof is server-side: the PAT is dead the moment the
    // revoke lands (401 invalid_token, RFC 6750).
    const after = await fetch(new URL('/api/mcp', app), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(after.status).toBe(401);

    // The UX proof is client-side (#228, found by this journey in #154):
    // the revoke revalidates `my-tokens`, so THIS session's profile list
    // refetches on the navigation back — the row is gone with no reload
    // and no fresh context. (Before the fix the cached query kept the
    // revoked connection on /profile until a full reload.)
    await expect(
      page.getByRole('link', { name: new RegExp(`${connectionName}.*Manage`) }),
    ).toHaveCount(0);
  });
});

test('Deny mints no code and shares nothing', async ({ page }) => {
  const run = Date.now().toString(36);
  const { challenge } = pkce();
  await gotoHydrated(
    page,
    authorizeUrl('http://localhost:3000', {
      clientId: `e2e-denied-${run}`,
      redirectUri: `http://localhost:45123/callback`,
      challenge,
      state: `state-${run}`,
    }),
  );
  await page.getByRole('button', { name: 'Deny' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing was shared' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Allow access' })).toHaveCount(0);
  // No redirect happened: the client's callback never received a code.
  await expect(page).toHaveURL(/\/mcp\/authorize/);
});

test('a desktop app opens over the browser: the tab left behind says it is done', async ({
  page,
}) => {
  const run = Date.now().toString(36);
  const { challenge } = pkce();
  await gotoHydrated(
    page,
    authorizeUrl('http://localhost:3000', {
      clientId: `e2e-desktop-${run}`,
      // No page answers an app's own scheme, so the browser stays here.
      redirectUri: 'cursor://anysphere.cursor-mcp/oauth/callback',
      challenge,
      state: `state-${run}`,
    }),
  );
  await page.getByLabel('Callback host').fill('anysphere.cursor-mcp');
  await page.getByRole('button', { name: 'Allow access' }).click();
  await expect(page.getByRole('heading', { name: 'Access allowed' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Cursor' })).toHaveAttribute(
    'href',
    /^cursor:\/\/anysphere\.cursor-mcp\/oauth\/callback\?code=mcp_/,
  );
  await expect(page.getByRole('button', { name: 'Allow access' })).toHaveCount(0);

  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'You already answered this request' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Allow access' })).toHaveCount(0);
});
