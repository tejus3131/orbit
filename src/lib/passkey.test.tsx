// The passkey helpers' contract: unsupported browsers get a clear
// fallback message (never a raw WebAuthn error), a dismissal is not an
// error, and every failure resolves (never throws) so callers render it
// inline. The browser client is stubbed at the module boundary.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signInWithPasskeyMock = vi.fn();
const registerPasskeyMock = vi.fn();

vi.mock('./supabase-client', () => ({
  browserClient: () => ({
    auth: { signInWithPasskey: signInWithPasskeyMock, registerPasskey: registerPasskeyMock },
  }),
}));

import { addPasskey, passkeyError, passkeysSupported, signInWithPasskey } from './passkey';

beforeEach(() => {
  signInWithPasskeyMock.mockReset();
  registerPasskeyMock.mockReset();
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal(
    'PublicKeyCredential',
    class {
      static isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('passkeysSupported', () => {
  it('is true in a secure context with WebAuthn', () => {
    expect(passkeysSupported()).toBe(true);
  });

  it('is false without PublicKeyCredential (old browser)', () => {
    vi.stubGlobal('PublicKeyCredential', undefined);
    expect(passkeysSupported()).toBe(false);
  });

  it('is false in an insecure context', () => {
    vi.stubGlobal('isSecureContext', false);
    expect(passkeysSupported()).toBe(false);
  });
});

describe('signInWithPasskey', () => {
  it('resolves ok on success', async () => {
    signInWithPasskeyMock.mockResolvedValue({ error: null });
    const result = await signInWithPasskey();
    expect(result.ok).toBe(true);
  });

  it('maps a user dismissal to cancelled (not an error)', async () => {
    signInWithPasskeyMock.mockResolvedValue({
      error: Object.assign(new Error('The operation either timed out or was not allowed.'), {
        name: 'NotAllowedError',
      }),
    });
    const result = await signInWithPasskey();
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
  });

  it('maps an unsupported browser to a fallback message without calling WebAuthn', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined);
    const result = await signInWithPasskey();
    expect(result.ok).toBe(false);
    expect(result.error).toContain('does not support passkeys');
    expect(signInWithPasskeyMock).not.toHaveBeenCalled();
  });

  it('maps a challenge expiry to a retry message', async () => {
    signInWithPasskeyMock.mockResolvedValue({
      error: Object.assign(new Error('challenge expired'), { code: 'webauthn_challenge_expired' }),
    });
    const result = await signInWithPasskey();
    expect(result.ok).toBe(false);
    expect(result.error).toContain('expired');
  });

  it('never throws on unexpected failures', async () => {
    signInWithPasskeyMock.mockRejectedValue(new Error('network down'));
    const result = await signInWithPasskey();
    expect(result.ok).toBe(false);
    expect(result.error).toBe('network down');
  });
});

describe('addPasskey', () => {
  it('resolves ok on success', async () => {
    registerPasskeyMock.mockResolvedValue({ error: null });
    const result = await addPasskey();
    expect(result.ok).toBe(true);
  });

  it('maps an already-registered passkey to a clear message', async () => {
    registerPasskeyMock.mockResolvedValue({
      error: Object.assign(new Error('credential already exists'), {
        name: 'InvalidStateError',
      }),
    });
    const result = await addPasskey();
    expect(result.ok).toBe(false);
    expect(result.error).toContain('already exists');
  });

  it('maps a dismissal to cancelled', async () => {
    registerPasskeyMock.mockResolvedValue({
      error: Object.assign(new Error('not allowed'), { name: 'NotAllowedError' }),
    });
    const result = await addPasskey();
    expect(result.cancelled).toBe(true);
  });
});

describe('passkeyError', () => {
  it('treats NotAllowedError as a cancellation', () => {
    const mapped = passkeyError(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    expect(mapped.cancelled).toBe(true);
  });

  it('maps SecurityError to a wrong-site message', () => {
    const mapped = passkeyError(Object.assign(new Error('x'), { name: 'SecurityError' }));
    expect(mapped.message).toContain('does not belong to this site');
  });

  it('collapses unknown errors to a generic retry message', () => {
    const mapped = passkeyError(new Error('weird'));
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toBe('weird');
  });

  it('handles non-Error throws', () => {
    const mapped = passkeyError('a string');
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toContain('failed');
  });
});
