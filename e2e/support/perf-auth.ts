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
//   * nightly preview run: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY +
//     E2E_PERF_EMAIL/NAME from the workflow env (ADR-15: credentials
//     only in scheduled/dispatched runs, never PR runs).
import { expect, type Page } from '@playwright/test';

import { localStack } from './stack';

type AdminTarget = { apiUrl: string; serviceKey: string; email: string; name: string };

/** The nightly workflow overrides these via env; locally they fall back
 *  to the running stack and the seeded owner (e2e/support/seed.ts). The
 *  stack is read only when the env did not carry a target — the nightly
 *  runner has no local stack at all. */
export function perfTarget(): AdminTarget {
  const stack =
    process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? null : localStack();
  return {
    apiUrl: process.env.SUPABASE_URL ?? stack!.apiUrl,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? stack!.secretKey,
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

/** Mint a one-time magic-link token for `email` and redeem it through
 *  the app's own /auth/confirm route in `page`'s context. */
export async function signInWithAdminLink(page: Page): Promise<void> {
  const { apiUrl, serviceKey, email, name } = perfTarget();
  const origin = new URL(page.url()).origin;

  const res = await fetch(`${apiUrl}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ type: 'magiclink', email }),
  });
  if (!res.ok) {
    throw new Error(`perf auth: generate_link failed (${res.status}) — is ${email} a user here?`);
  }
  const tokenHash = ((await res.json()) as GenerateLinkResponse).hashed_token;
  if (!tokenHash) throw new Error('perf auth: generate_link returned no hashed_token');

  await page.goto(`${origin}/auth/confirm?token_hash=${tokenHash}&type=magiclink`);
  // confirm verifies, sets the session cookies and 302s to `/`; a used or
  // expired token lands on /sign-in?error=… instead.
  await page.waitForURL((url) => !url.pathname.startsWith('/auth/'));
  await expect(page.getByRole('button', { name })).toBeVisible({ timeout: 15_000 });
}
