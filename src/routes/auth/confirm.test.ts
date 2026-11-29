// The auth landing route's contract: a valid code (or token_hash) becomes
// a session and a 302 to the intended page; every failure mode — expired,
// reused, malformed, cancelled OAuth, provider errors — lands back on
// /sign-in with an actionable message that never echoes provider text or
// reveals account state. The Supabase client is stubbed at the module
// boundary; the test pins the SHAPE, not the database.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const exchangeCodeForSession = vi.fn();
const verifyOtp = vi.fn();

vi.mock('../../server/supabase', () => ({
  createSupabaseRequestClient: () => ({
    auth: { exchangeCodeForSession, verifyOtp },
  }),
}));

import { GET } from './confirm';

function event(url: string, cookie = '') {
  return {
    request: new Request(url, { headers: cookie ? { cookie } : {} }),
    response: { headers: new Headers() },
  } as never;
}

beforeEach(() => {
  exchangeCodeForSession.mockReset();
  verifyOtp.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /auth/confirm', () => {
  it('exchanges a PKCE code, establishes the session, and lands on /', async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    const response = (await GET(event('https://x.test/auth/confirm?code=abc123'))) as Response;
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://x.test/');
    // The session cookies queued by the exchange ride the redirect.
    expect(exchangeCodeForSession).toHaveBeenCalledWith('abc123');
  });

  it('redeems an explicit token_hash link via verifyOtp', async () => {
    verifyOtp.mockResolvedValue({ error: null });
    const response = (await GET(
      event('https://x.test/auth/confirm?token_hash=tok&type=signup'),
    )) as Response;
    expect(response.status).toBe(302);
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'tok', type: 'signup' });
  });

  it('consumes the ob_next cookie and lands there', async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    const response = (await GET(
      event('https://x.test/auth/confirm?code=abc', 'ob_next=%2Finvite%2Ftok9'),
    )) as Response;
    expect(response.headers.get('location')).toBe('https://x.test/invite/tok9');
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('ob_next=');
  });

  it('drops an unsafe ob_next value and lands on /', async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    const response = (await GET(
      event('https://x.test/auth/confirm?code=abc', 'ob_next=%2F%2Fevil.test'),
    )) as Response;
    expect(response.headers.get('location')).toBe('https://x.test/');
  });

  it('survives a malformed ob_next cookie (bad percent-encoding) and lands on /', async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    // %E0%A4%A is a truncated UTF-8 sequence — decodeURIComponent throws
    // URIError on it. The landing must degrade to /, not 500.
    const response = (await GET(
      event('https://x.test/auth/confirm?code=abc', 'ob_next=%E0%A4%A'),
    )) as Response;
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://x.test/');
  });

  it('maps an expired link to an actionable message without leaking state', async () => {
    exchangeCodeForSession.mockResolvedValue({
      error: { message: 'flow state expired', code: 'flow_state_expired' },
    });
    const response = (await GET(event('https://x.test/auth/confirm?code=abc'))) as Response;
    expect(response.status).toBe(302);
    const location = response.headers.get('location') ?? '';
    expect(location).toContain('/sign-in?error=');
    expect(decodeURIComponent(location)).toContain('expired');
    expect(decodeURIComponent(location)).not.toContain('flow state');
  });

  it('maps a reused link to a neutral already-used message', async () => {
    exchangeCodeForSession.mockResolvedValue({
      error: { message: 'flow state not found', code: 'flow_state_not_found' },
    });
    const response = (await GET(event('https://x.test/auth/confirm?code=abc'))) as Response;
    const location = decodeURIComponent(response.headers.get('location') ?? '');
    expect(location).toContain('already used or is invalid');
  });

  it('collapses unknown exchange failures to one neutral sentence', async () => {
    exchangeCodeForSession.mockResolvedValue({
      error: { message: 'User from link not found on project' },
    });
    const response = (await GET(event('https://x.test/auth/confirm?code=abc'))) as Response;
    const location = decodeURIComponent(response.headers.get('location') ?? '');
    expect(location).toContain('did not work');
    // The raw GoTrue text (which hints at account existence) never ships.
    expect(location).not.toContain('not found on project');
  });

  it('handles a cancelled OAuth round-trip (access_denied)', async () => {
    const response = (await GET(
      event('https://x.test/auth/confirm?error=access_denied&error_description=The+user+denied'),
    )) as Response;
    const location = decodeURIComponent(response.headers.get('location') ?? '');
    expect(location).toContain('cancelled');
    expect(location).not.toContain('The user denied');
  });

  it('handles a provider-side OAuth failure without echoing provider text', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = (await GET(
      event(
        'https://x.test/auth/confirm?error=server_error&error_code=unexpected_failure&error_description=internal+detail',
      ),
    )) as Response;
    const location = decodeURIComponent(response.headers.get('location') ?? '');
    expect(location).toContain('provider reported a problem');
    expect(location).not.toContain('internal detail');
    // The real reason reaches the server log, never the user.
    expect(warn).toHaveBeenCalledWith(
      '[authConfirm] provider error:',
      'server_error',
      'unexpected_failure',
      'internal detail',
    );
  });

  it('rejects a callback with neither code nor token_hash', async () => {
    const response = (await GET(event('https://x.test/auth/confirm'))) as Response;
    const location = decodeURIComponent(response.headers.get('location') ?? '');
    expect(location).toContain('incomplete');
  });
});
