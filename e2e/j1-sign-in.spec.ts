// J1: magic-link sign-in, the signed-out deep-link return path (#105),
// and sign-out scope (#238). GoTrue refuses a second link for one
// address within a second (max_frequency), so every sign-in running
// concurrently in the chromium project uses its own address: Bea and
// Adam here, whom the setup project never signs in.
import { expect, test, type Page } from './support/test';
import { holdFor } from './support/quiet';

import { signInWithMagicLink } from './support/auth';
import { gotoHydrated } from './support/board';
import { authorizeUrl, exchangeCode, mcpCall, pkce } from './support/mcp-client';
import { localStack } from './support/stack';
import { BOARDS } from './support/seed';
import { sayYes } from './support/confirm';

const BETA = { email: 'beta@example.test', name: 'Bea Beta' };
const ADMIN = { email: 'admin@example.test', name: 'Adam Admin' };

test('magic link signs in and lands on home', { tag: '@smoke' }, async ({ page }) => {
  await page.goto('/auth');
  await signInWithMagicLink(page, BETA.email);

  await expect(page).toHaveURL('/home');
  await expect(page.getByRole('button', { name: BETA.name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
});

test(
  'a signed-out board deep link returns to the board after sign-in',
  { tag: '@smoke' },
  async ({ page }) => {
    const boardPath = `/b/${BOARDS.roadmap}`;
    await page.goto(boardPath);

    await expect(page).toHaveURL(`/auth?next=${encodeURIComponent(boardPath)}`);
    await signInWithMagicLink(page, ADMIN.email);

    // The entry address replaces itself with `/w/:ws/b/:board`; either counts.
    await expect(page).toHaveURL(new RegExp(`${boardPath}$`));
    // Editors see the board name as its rename control.
    await expect(page.getByRole('button', { name: 'Roadmap', exact: true })).toBeVisible();
  },
);

// #238: sign-out scope. The menu's Sign out is LOCAL — it ends only the
// device it runs on; "Sign out of all devices" (profile → Security) is
// the deliberate global extra. MCP connections ride api_tokens, not
// auth sessions, so neither action may touch them — the journey holds
// that to account with a connection it mints through the real consent
// flow and keeps calling through both sign-outs. Two browser contexts
// stand in for two devices of one account. The account is fresh —
// created by the first sign-in, like J7's — so no other journey's OTP
// traffic shares its rate window: GoTrue refuses a second link for one
// address within a second (max_frequency), and the two devices sign in
// back-to-back, so each sign-in waits the window out first.
test('sign out ends only this device; all devices ends every one — MCP connections survive both', async ({
  browser,
}) => {
  const app = 'http://localhost:3000';
  const run = Date.now().toString(36);
  const email = `signout-scope-${run}@example.test`;
  // The fresh account's display name is the email's local part (0023).
  const NAME = `signout-scope-${run}`;
  const redirectUri = 'http://localhost:45123/callback';
  const clientId = `e2e-signout-${run}`;
  const { verifier, challenge } = pkce();

  const contextA = await browser.newContext({ serviceWorkers: 'block' });
  const contextB = await browser.newContext({ serviceWorkers: 'block' });
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  // The wait counts from the end of the previous sign-in, which is after
  // GoTrue sent that link. Counting from before the request let a slow
  // first send leave less than max_frequency between the two (CI flake).
  let signedInAt = 0;
  const signInDevice = async (page: Page) => {
    const waitMs = 1100 - (Date.now() - signedInAt);
    if (waitMs > 0) await holdFor(page, waitMs);
    await signInWithMagicLink(page, email);
    signedInAt = Date.now();
  };

  try {
    // Two devices, one account.
    await signInDevice(pageA);
    await signInDevice(pageB);

    // A real MCP connection for the account (the J2 consent flow,
    // loopback client): its token must keep working through both
    // sign-outs.
    await pageA.route(`${redirectUri}*`, (route) =>
      route.fulfill({ contentType: 'text/html', body: 'fake client callback' }),
    );
    await gotoHydrated(
      pageA,
      authorizeUrl(app, { clientId, redirectUri, challenge, state: `state-${run}` }),
    );
    await pageA.getByPlaceholder('e.g. VS Code').fill(`E2E sign-out probe ${run}`);
    await pageA.getByRole('button', { name: 'Allow access' }).click();
    await pageA.waitForURL((url) => url.origin === 'http://localhost:45123');
    const exchanged = await exchangeCode(app, {
      code: new URL(pageA.url()).searchParams.get('code') ?? '',
      verifier,
      clientId,
      redirectUri,
    });
    expect(exchanged.ok, 'the consent flow minted a PAT').toBe(true);
    if (!exchanged.ok) throw new Error(`${exchanged.error}: ${exchanged.description}`);
    const pat = exchanged.accessToken;

    const mcpStillSpeaks = async () => {
      await mcpCall(app, pat, 'initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'e2e-signout', version: '0.0.0' },
      });
      const me = await mcpCall<{ content: { text: string }[] }>(app, pat, 'tools/call', {
        name: 'get_me',
        arguments: {},
      });
      // The account's display name is the email's local part
      // (handle_new_user, 0023) — the run tag proves it is THIS journey's
      // user, not another's.
      expect(me.content[0]!.text).toContain(email);
    };

    // The consent redirect left pageA on the fake client's callback —
    // come back to the app before driving its UI.
    const signedOutNav = (page: Page) =>
      expect(page.getByRole('navigation').getByRole('link', { name: 'Sign in' })).toBeVisible();

    await test.step('the menu sign-out is local: this device signs out, the other stays signed in', async () => {
      await gotoHydrated(pageA, '/home');
      await pageA.getByRole('button', { name: NAME }).click();
      await pageA.getByRole('menuitem', { name: 'Sign out' }).click();
      await sayYes(pageA, 'Sign out');
      await signedOutNav(pageA);

      // The other device reloads still signed in.
      await pageB.reload();
      await expect(pageB.getByRole('button', { name: NAME })).toBeVisible();

      // The MCP connection never noticed.
      await mcpStillSpeaks();
    });

    await test.step('"Sign out of all devices" ends every session; MCP connections untouched', async () => {
      await signInDevice(pageA);
      await gotoHydrated(pageA, '/home/security');
      await pageA.getByRole('button', { name: 'Sign out of all devices…' }).click();
      // The confirmation says what it does — and what it does NOT do.
      await expect(pageA.getByText('AI agent (MCP) connections are NOT revoked')).toBeVisible();
      await pageA.getByRole('button', { name: 'Sign out everywhere' }).click();
      await signedOutNav(pageA);

      // The other device's session died too.
      await pageB.reload();
      await signedOutNav(pageB);

      // The MCP connection outlived the global sign-out.
      await mcpStillSpeaks();
    });
  } finally {
    await contextA.close();
    await contextB.close();
    // Leave no fixture behind: the probe connection was this journey's
    // own (scoped by name; the fresh account holds nothing else). Quiet
    // on failure — the real error is already being reported; no verify
    // on success — a leftover row would never break a later journey
    // anyway. The secret key rides the apikey header only (AGENTS.md).
    try {
      const { apiUrl, secretKey } = localStack();
      await fetch(
        `${apiUrl}/rest/v1/api_tokens?name=like.${encodeURIComponent('E2E sign-out probe%')}`,
        { method: 'DELETE', headers: { apikey: secretKey } },
      ).catch(() => {});
    } catch {
      // the stack lookup itself failed — nothing to clean up against
    }
  }
});
