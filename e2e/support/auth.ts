// Magic-link sign-in through the real UI: the sign-in form's server
// action stores the PKCE verifier cookie in THIS browser context, so the
// emailed link must be opened in the same context — exactly as a person
// would. The link is read from the local stack's Mailpit API.
import { expect, type Page } from '@playwright/test';

import { localStack } from './stack';

type MailpitSummary = { ID: string };

// Mailpit helpers, exported for journeys that split the ceremony: the
// email link opens in a SECOND page of the same context (exactly as a
// person's mail app does), so the request page and the verifying page
// can differ (#251).
export async function messageIds(email: string): Promise<Set<string>> {
  const url = `${localStack().mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Mailpit search failed: ${res.status}`);
  const body = (await res.json()) as { messages: MailpitSummary[] };
  return new Set(body.messages.map((m) => m.ID));
}

export async function magicLinkFrom(id: string): Promise<string> {
  const res = await fetch(`${localStack().mailpitUrl}/api/v1/message/${id}`);
  const body = (await res.json()) as { Text: string };
  const link = body.Text.match(/https?:\/\/\S+\/auth\/v1\/verify\?\S+/)?.[0];
  if (!link) throw new Error('No magic link in the sign-in email');
  return link;
}

/**
 * Sign `email` in. Starts from the current page when it is already the
 * sign-in page (so a `?next=` the app put there is kept), otherwise
 * from /auth.
 */
export async function signInWithMagicLink(
  page: Page,
  email: string,
  options: { form?: 'sign_in' | 'create'; stopAtWelcome?: boolean } = {},
): Promise<void> {
  if (!new URL(page.url(), 'http://x').pathname.startsWith('/auth')) {
    await page.goto('/auth');
  }
  // Mail already in the inbox for this address is ignored by id, not by
  // timestamp — the Mailpit container's clock is not ours.
  const before = await messageIds(email);
  await page.getByLabel('Email').fill(email);
  await page
    .getByRole('button', {
      name: options.form === 'create' ? 'Create account with email' : 'Email me a sign-in link',
    })
    .click();
  await expect(page.getByText('Check your inbox')).toBeVisible();

  let fresh: string | undefined;
  await expect
    .poll(
      async () => {
        fresh = [...(await messageIds(email))].find((id) => !before.has(id));
        return fresh;
      },
      { message: `magic link email for ${email}`, timeout: 15_000 },
    )
    .toBeTruthy();

  await page.goto(await magicLinkFrom(fresh!));
  // GoTrue verifies, 302s to /auth/confirm, which sets the session and
  // 302s on to the return path.
  await page.waitForURL((url) => !url.pathname.startsWith('/auth/') && url.port !== '54321');
  if (!options.stopAtWelcome) await passWelcome(page);
}

/** A new account meets the welcome page first (ADR-0044): agree and go on. An
 *  account that agreed before never sees it. */
export async function passWelcome(page: Page): Promise<void> {
  if (new URL(page.url()).pathname !== '/welcome') return;
  await page.waitForFunction(
    () => (globalThis as { _$HY?: { done?: boolean } })._$HY?.done === true,
  );
  await page.getByRole('checkbox', { name: /I am 18 or older/ }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL((url) => url.pathname !== '/welcome');
}
