// Perf-journey sign-in that works against ANY target — the local stack
// or a deployed preview (card #125's nightly run) — without an inbox to
// read. GoTrue's ADMIN API (`POST /auth/v1/admin/generate_link`) mints a
// one-time token for the perf account, and the redemption goes through
// the app's OWN /auth/confirm route in its token_hash form
// (`?token_hash=…&type=magiclink` → `verifyOtp` server-side): the
// session cookies are set by the same code path every real magic link
// uses, so the measured app behaves exactly as it does for a person.
// The PKCE `code` form is NOT used — it needs the code-verifier cookie
// only the sign-in form's own call creates, which a minted link has no
// counterpart of (confirm.ts: "the token_hash form is kept for
// explicit-OTP links" — this is that).
//
// Where the credentials come from:
//   * local stack: `supabase status -o env` (fixed local defaults —
//     public knowledge, useless against a hosted project).
//   * nightly preview run: SUPABASE_URL + SUPABASE_SECRET_KEY +
//     E2E_PERF_EMAIL/NAME from the workflow env (ADR-15: credentials
//     only in scheduled/dispatched runs, never PR runs).
import { expect, request, type APIResponse, type Page } from '@playwright/test';

import { localStack } from './stack';

type AdminTarget = { apiUrl: string; secretKey: string; email: string; name: string };

/** The nightly workflow overrides these via env; locally they fall back
 *  to the running stack and the seeded owner (e2e/support/seed.ts). The
 *  stack is read only when the env did not carry a target — the nightly
 *  runner has no local stack at all. */
export function perfTarget(): AdminTarget {
  const stack = process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY ? null : localStack();
  return {
    apiUrl: process.env.SUPABASE_URL ?? stack!.apiUrl,
    secretKey: process.env.SUPABASE_SECRET_KEY ?? stack!.secretKey,
    email: process.env.E2E_PERF_EMAIL ?? 'owner@example.test',
    name: process.env.E2E_PERF_NAME ?? 'Olivia Owner',
  };
}

type GenerateLinkResponse = {
  // GoTrue's admin response: the user object plus the minted one-time
  // token at the TOP level. `hashed_token` is what /auth/confirm's
  // verifyOtp(token_hash) form redeems; `action_link` (unused here) is
  // the PKCE-style link that needs a verifier cookie we have no
  // counterpart of.
  hashed_token?: string;
};

/** Pass the Cloudflare Access gate in front of a deployed target: the
 *  service-token pair is exchanged ONCE, through an API request
 *  context — never the browser — for the CF_Authorization session
 *  cookie. The cookie is domain-scoped to the target origin by
 *  construction, so no cross-origin request (Supabase, any third
 *  party) ever carries the credentials; context-wide request headers
 *  would have attached them everywhere. No pair in the env (local
 *  runs, no gate) is a no-op. */
export async function passCloudflareAccess(page: Page, baseURL: string): Promise<void> {
  const id = process.env.CF_ACCESS_CLIENT_ID;
  const secret = process.env.CF_ACCESS_CLIENT_SECRET;
  if (!id || !secret) return;
  const api = await request.newContext({
    baseURL,
    extraHTTPHeaders: { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret },
  });
  try {
    // Any URL behind the gate makes Access validate the pair and set
    // the CF_Authorization cookie on the origin.
    // No redirect following: the first response is Access's verdict, and
    // the service-token headers never travel to another host.
    const verdict = await api.get('/', { maxRedirects: 0 });
    const { cookies } = await api.storageState();
    const cookie = cookies.find((c) => c.name === 'CF_Authorization');
    if (!cookie) {
      throw new Error(
        `perf auth: Access set no CF_Authorization cookie (${describeVerdict(verdict, id)})`,
      );
    }
    await page.context().addCookies([cookie]);
  } finally {
    await api.dispose();
  }
}

/** What Access answered, safe for a public log: the status, the host it
 *  sent us to (never the query), whether it recognised the service token
 *  (a flag its login redirect carries), and the shape of the client id.
 *  No value of any credential or cookie. */
function describeVerdict(response: APIResponse, clientId: string): string {
  const facts = [`HTTP ${response.status()}`];
  const location = response.headers()['location'];
  if (location) {
    const target = new URL(location, response.url());
    facts.push(`redirects to ${target.host}`);
    const claims = target.searchParams.get('meta')?.split('.')[1];
    if (claims) {
      try {
        const recognised = (
          JSON.parse(Buffer.from(claims, 'base64url').toString()) as {
            service_token_status?: unknown;
          }
        ).service_token_status;
        if (typeof recognised === 'boolean') facts.push(`token recognised: ${recognised}`);
      } catch {
        // an unreadable meta claim only costs this one fact
      }
    }
  }
  facts.push(`client id ends in .access: ${clientId.endsWith('.access')}`);
  facts.push(`client id has surrounding space: ${clientId !== clientId.trim()}`);
  return facts.join('; ');
}

/** Mint a one-time magic-link token for the perf account and redeem it
 *  through the app's own /auth/confirm route in `page`'s context. */
export async function signInWithAdminLink(page: Page): Promise<void> {
  const { apiUrl, secretKey, email, name } = perfTarget();
  const origin = new URL(page.url()).origin;

  // The secret key (sb_secret_…) is NOT a JWT — it rides the apikey
  // header only, never Authorization: Bearer (Supabase's own guidance;
  // a Bearer slot expects a signed token, and GoTrue would not grant
  // the admin role from this key there).
  const res = await fetch(`${apiUrl}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: {
      apikey: secretKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ type: 'magiclink', email }),
  });
  if (!res.ok) {
    // No email in the message: the perf account's address is a preview
    // secret, and this repo's CI logs are public.
    throw new Error(
      `perf auth: generate_link failed (HTTP ${res.status}) — is the perf account a user on this target?`,
    );
  }
  const tokenHash = ((await res.json()) as GenerateLinkResponse).hashed_token;
  if (!tokenHash) throw new Error('perf auth: generate_link returned no hashed_token');

  // The redemption URL carries the one-time token in its query, and a
  // live token is redeemable by anyone who reads it — this repo is
  // public, so a failure must NEVER re-print the URL (Playwright's own
  // goto/waitForURL errors embed it). Catch and rethrow with the token
  // stripped; the navigation failure itself is not actionable anyway.
  try {
    await page.goto(`${origin}/auth/confirm?token_hash=${tokenHash}&type=magiclink`);
  } catch {
    throw new Error('perf auth: the /auth/confirm navigation failed (token_hash redacted)');
  }
  // confirm verifies, sets the session cookies and 302s to `/`; a used or
  // expired token lands on /sign-in?error=… instead.
  try {
    await page.waitForURL((url) => !url.pathname.startsWith('/auth/'));
  } catch {
    throw new Error(
      'perf auth: the session redirect never left /auth — the token was rejected (used, expired or malformed)',
    );
  }
  await expect(page.getByRole('button', { name })).toBeVisible({ timeout: 15_000 });
}
