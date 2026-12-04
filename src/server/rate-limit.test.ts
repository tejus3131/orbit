// @vitest-environment node
// The keyed request limits' web half (0120, card #116): the client
// address key derives ONLY from the platform header (hashed, never
// stored raw; absent means local development and no key), the take call
// maps the database's answer to a wait in milliseconds, and a failed
// call allows the request — the sign-in email that follows needs the
// same database, so an unreachable counter already fails the request
// on its own.
import { describe, expect, it } from 'vitest';

import {
  clientIpKey,
  type KeyedLimitClient,
  retryAfterSeconds,
  SIGN_IN_EMAIL_LIMIT,
  takeKeyedLimit,
} from './rate-limit';

const TEST_IP = '203.0.113.7';
// sha256('203.0.113.7') — a pinned vector, so the hashing contract
// cannot drift with the implementation.
const TEST_IP_SHA256 = 'fec52565aa0cf18f57d7cf5b3ac728503b8992d2d6f7d46da1d1201090902b02';

function requestWith(headers: Record<string, string>): Request {
  return new Request('https://orbit.test/sign-in', { method: 'POST', headers });
}

describe('clientIpKey', () => {
  it('hashes the platform-set client address with the pinned vector', async () => {
    expect(await clientIpKey(requestWith({ 'cf-connecting-ip': TEST_IP }))).toBe(TEST_IP_SHA256);
  });

  it('returns null when the platform set no address (local development)', async () => {
    expect(await clientIpKey(requestWith({}))).toBeNull();
  });

  it('never keys on client-supplied forwarded-for hops', async () => {
    // A caller-controlled x-forwarded-for must not become a key: the
    // platform header is the only source, and here it is absent.
    const key = await clientIpKey(requestWith({ 'x-forwarded-for': TEST_IP }));
    expect(key).toBeNull();
  });

  it('keys different addresses apart', async () => {
    const other = await clientIpKey(requestWith({ 'cf-connecting-ip': '198.51.100.9' }));
    expect(other).not.toBe(TEST_IP_SHA256);
    expect(other).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('takeKeyedLimit', () => {
  function fakeClient(answer: { data?: unknown; error?: unknown } | 'throw') {
    return {
      rpc: async () => {
        if (answer === 'throw') throw new Error('unreachable');
        const { data, error } = answer as { data?: unknown; error?: unknown };
        return { data, error };
      },
    };
  }

  it('returns the database wait when the caller is over the ceiling', async () => {
    expect(
      await takeKeyedLimit(
        fakeClient({ data: 2500 }) as unknown as KeyedLimitClient,
        SIGN_IN_EMAIL_LIMIT,
        'k',
      ),
    ).toBe(2500);
  });

  it('returns 0 when the request is allowed', async () => {
    expect(
      await takeKeyedLimit(
        fakeClient({ data: 0 }) as unknown as KeyedLimitClient,
        'sign_in_email',
        'k',
      ),
    ).toBe(0);
  });

  it('fails open: an erroring call allows the request', async () => {
    expect(
      await takeKeyedLimit(
        fakeClient({ data: null, error: { message: 'boom' } }) as unknown as KeyedLimitClient,
        'sign_in_email',
        'k',
      ),
    ).toBe(0);
    expect(
      await takeKeyedLimit(
        fakeClient('throw') as unknown as KeyedLimitClient,
        'sign_in_email',
        'k',
      ),
    ).toBe(0);
  });

  it('treats a non-numeric answer as allowed', async () => {
    expect(
      await takeKeyedLimit(
        fakeClient({ data: null }) as unknown as KeyedLimitClient,
        'sign_in_email',
        'k',
      ),
    ).toBe(0);
    expect(
      await takeKeyedLimit(
        fakeClient({ data: 'not-a-number' }) as unknown as KeyedLimitClient,
        'sign_in_email',
        'k',
      ),
    ).toBe(0);
  });
});

describe('retryAfterSeconds', () => {
  it('ceils to whole seconds, floored at one', () => {
    expect(retryAfterSeconds(1)).toBe(1);
    expect(retryAfterSeconds(0)).toBe(1);
    expect(retryAfterSeconds(2001)).toBe(3);
    expect(retryAfterSeconds(60_000)).toBe(60);
  });
});
