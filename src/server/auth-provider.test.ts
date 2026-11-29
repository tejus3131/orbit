// @vitest-environment node
// The OAuth initiation core's contract: only google/github are accepted,
// the redirect_to is always THIS origin's /auth/confirm (environment-
// correct by construction — the origin is the request's, never a
// hardcoded URL), the return path rides the ob_next cookie, and Supabase
// failures map to actionable messages. The Supabase client is stubbed at
// the module boundary; the request scope is the framework's real one.
// (The form action wrapper around this core — the redirect throw — is
// exercised end-to-end by the /auth/confirm suite on the landing side.)
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

const signInWithOAuth = vi.fn();

vi.mock('./supabase', () => ({
  createSupabaseRequestClient: () => ({
    auth: { signInWithOAuth },
  }),
}));

import { providerError, startProviderSignIn } from './auth-provider';

// The request scope is the framework's AsyncLocalStorage under a
// Symbol.for key (the deliberate global contract getRequestEvent reads).
const requestScope = new AsyncLocalStorage<RequestEvent>();
beforeAll(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('solid.RequestContext')] = requestScope;
});

beforeEach(() => {
  signInWithOAuth.mockReset();
});

/** Run the core inside a request scope; returns [result, event]. */
async function runInScope(formData: FormData, url = 'https://preview.orbit.test/sign-in') {
  const event = createRequestEvent(new Request(url, { method: 'POST' }));
  const result = await requestScope.run(event, () => startProviderSignIn(formData));
  return [result, event] as const;
}

function formDataWith(provider: string, next?: string): FormData {
  const formData = new FormData();
  formData.set('provider', provider);
  if (next !== undefined) formData.set('next', next);
  return formData;
}

describe('startProviderSignIn', () => {
  it('asks Supabase for google with THIS origin confirm redirect', async () => {
    signInWithOAuth.mockResolvedValue({
      data: { url: 'https://accounts.google.test/o/oauth2/v2/auth?client_id=x' },
      error: null,
    });
    const [result] = await runInScope(formDataWith('google'));
    expect(signInWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ provider: 'google' }));
    const options = signInWithOAuth.mock.calls[0][0].options;
    // The redirect back is THIS origin's confirm route — never a
    // hardcoded production URL.
    expect(options.redirectTo).toBe('https://preview.orbit.test/auth/confirm');
    expect(result.url).toContain('accounts.google.test');
  });

  it('asks Supabase for github the same way', async () => {
    signInWithOAuth.mockResolvedValue({
      data: { url: 'https://github.test/login/oauth/authorize?client_id=y' },
      error: null,
    });
    const [result] = await runInScope(formDataWith('github'));
    expect(signInWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ provider: 'github' }));
    expect(result.url).toContain('github.test');
  });

  it('queues a safe next path on the ob_next cookie', async () => {
    signInWithOAuth.mockResolvedValue({ data: { url: 'https://x.test/oauth' }, error: null });
    const [, event] = await runInScope(formDataWith('google', '/invite/tok7'));
    const setCookie = event.response.headers.getSetCookie().join('\n');
    expect(setCookie).toContain('ob_next=/invite/tok7');
  });

  it('drops an unsafe next value (open-redirect attempt)', async () => {
    signInWithOAuth.mockResolvedValue({ data: { url: 'https://x.test/oauth' }, error: null });
    const [, event] = await runInScope(formDataWith('google', '//evil.test'));
    const setCookie = event.response.headers.getSetCookie().join('\n');
    expect(setCookie).not.toContain('ob_next=');
  });

  it('rejects an unknown provider without calling Supabase', async () => {
    await expect(runInScope(formDataWith('twitter'))).rejects.toThrow('Unknown sign-in provider');
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });

  it('surfaces a provider-disabled failure as an actionable message', async () => {
    signInWithOAuth.mockResolvedValue({
      data: null,
      error: { message: 'Provider is disabled', status: 400, code: 'provider_disabled' },
    });
    await expect(runInScope(formDataWith('github'))).rejects.toThrow(
      'That sign-in provider is not available right now.',
    );
  });

  it('fails closed when Supabase returns no URL', async () => {
    signInWithOAuth.mockResolvedValue({ data: {}, error: null });
    await expect(runInScope(formDataWith('google'))).rejects.toThrow('Could not start the sign-in');
  });
});

describe('providerError', () => {
  it('maps rate limits', () => {
    expect(providerError({ message: 'slow down', code: 'over_email_send_rate_limit' })).toContain(
      'Too many attempts',
    );
  });

  it('maps 5xx to a retry-later message', () => {
    expect(providerError({ message: 'boom', status: 503 })).toContain('having trouble');
  });

  it('collapses unknown codes to a neutral message (no GoTrue text leaks)', () => {
    expect(providerError({ message: 'User from link not found on project' })).toBe(
      'Sign-in failed — try again, or use another method.',
    );
  });

  it('never returns an empty message', () => {
    expect(providerError({ message: '' })).toContain('Sign-in failed');
  });

  it('maps unauthorized addresses without revealing account state', () => {
    expect(
      providerError({
        message: 'Email address not authorized',
        code: 'email_address_not_authorized',
      }),
    ).toBe('That email address cannot be used to sign in.');
  });
});
