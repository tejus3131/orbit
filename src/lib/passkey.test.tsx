// The passkey helpers' contract: unsupported browsers get a clear
// fallback message (never a raw WebAuthn error), a dismissal is not an
// error, and every failure resolves (never throws) so callers render it
// inline. The browser client is stubbed at the module boundary.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signInWithPasskeyMock = vi.fn();
const registerPasskeyMock = vi.fn();

vi.mock('./logger', () => ({ logError: vi.fn() }));

vi.mock('./supabase-client', () => ({
  browserClient: () => ({
    auth: {
      signInWithPasskey: signInWithPasskeyMock,
      registerPasskey: registerPasskeyMock,
    },
  }),
}));

import { logError } from './logger';
import {
  addPasskey,
  passkeyAutofillAvailable,
  passkeyAutofillSupported,
  passkeyError,
  passkeysSupported,
  signInWithPasskey,
  signInWithPasskeyAutofill,
} from './passkey';

beforeEach(() => {
  signInWithPasskeyMock.mockReset();
  registerPasskeyMock.mockReset();
  vi.mocked(logError).mockClear();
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
  vi.restoreAllMocks();
});

/** A DOMException-shaped error (Object.assign keeps the file's existing
 *  stubbing pattern uniform). */
function domError(name: string, message = name): Error {
  return Object.assign(new Error(message), { name });
}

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
    expect(result.error).not.toBe('network down');
    expect(result.error).toContain('try again');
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
    expect(mapped.message).toContain('try again');
  });

  it('handles non-Error throws', () => {
    const mapped = passkeyError('a string');
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toContain('failed');
  });
});

describe('passkeyError map (card #110)', () => {
  it('treats NotAllowedError as a silent cancel', () => {
    const mapped = passkeyError(
      domError('NotAllowedError', 'The operation either timed out or was not allowed.'),
    );
    expect(mapped.cancelled).toBe(true);
    expect(mapped.message).not.toContain('timed out');
  });

  it('treats AbortError as a silent cancel (auth-js ceremony abort)', () => {
    const mapped = passkeyError(domError('AbortError', 'Cancelling existing WebAuthn API call'));
    expect(mapped.cancelled).toBe(true);
    expect(mapped.message).not.toContain('Cancelling');
  });

  it('maps NotSupportedError to the unavailable copy (no longer lumped with AbortError)', () => {
    const mapped = passkeyError(domError('NotSupportedError', 'The user agent does not support'));
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toBe('Passkeys are unavailable here.');
  });

  it('maps UnknownError to a device-could-not-complete copy', () => {
    const mapped = passkeyError(
      domError('UnknownError', 'The authenticator was unable to process the specified options'),
    );
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toContain("device couldn't complete");
    expect(mapped.message).not.toContain('authenticator');
  });

  it('maps TypeError to a malformed-request copy', () => {
    const mapped = passkeyError(
      domError('TypeError', 'User ID was not between 1 and 64 characters'),
    );
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toContain('reload and try again');
    expect(mapped.message).not.toContain('User ID');
  });

  it('maps ConstraintError to the generic reach-sign-in copy', () => {
    const mapped = passkeyError(
      domError(
        'ConstraintError',
        'User verification was required but no available authenticator supported it',
      ),
    );
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toContain("Couldn't reach sign-in");
    expect(mapped.message).not.toContain('authenticator');
  });

  it('maps WebAuthnUnknownError to the generic reach-sign-in copy', () => {
    const mapped = passkeyError(
      Object.assign(new Error('a Non-Webauthn related error has occurred'), {
        name: 'WebAuthnUnknownError',
      }),
    );
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toContain("Couldn't reach sign-in");
  });

  it('maps AuthUnknownError to the generic reach-sign-in copy', () => {
    const mapped = passkeyError(
      Object.assign(new Error('WebAuthn ceremony failed'), { name: 'AuthUnknownError' }),
    );
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toContain("Couldn't reach sign-in");
    expect(mapped.message).not.toContain('ceremony');
  });

  it('maps a non-expiry AuthApiError (rate limit, 5xx) to the generic reach-sign-in copy', () => {
    const mapped = passkeyError(
      Object.assign(new Error('Too many requests'), {
        name: 'AuthApiError',
        code: 'over_request_rate_limit',
      }),
    );
    expect(mapped.cancelled).toBe(false);
    expect(mapped.message).toContain("Couldn't reach sign-in");
    expect(mapped.message).not.toContain('Too many requests');
  });

  it('the raw provider message never surfaces (unmapped Error)', () => {
    const mapped = passkeyError(
      new Error('Unmistakable raw browser English: OnboardingSymptomFlare!'),
    );
    expect(mapped.message).not.toContain('Unmistakable');
    // ...but the raw error is still logged (name + stack only) for diagnosis
    expect(logError).toHaveBeenCalledWith('passkey', 'unmapped_ceremony_error', expect.any(Error));
  });

  it('mapped branches never log', () => {
    passkeyError(domError('NotAllowedError'));
    passkeyError(domError('InvalidStateError'));
    passkeyError(domError('SecurityError'));
    passkeyError(domError('NotSupportedError'));
    passkeyError(domError('UnknownError'));
    passkeyError(domError('TypeError'));
    passkeyError(domError('EncodingError'));
    passkeyError(domError('DataError'));
    passkeyError(domError('OperationError'));
    passkeyError(Object.assign(new Error('x'), { name: 'AuthApiError', code: 'x' }));
    expect(logError).not.toHaveBeenCalled();
  });
});

describe('passkey autofill — conditional mediation (card #110)', () => {
  describe('passkeyAutofillSupported', () => {
    it('is true when the browser exposes the conditional-mediation probe', () => {
      // beforeEach's PublicKeyCredential stub has no probe — extend it.
      vi.stubGlobal(
        'PublicKeyCredential',
        class {
          static isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
          static isConditionalMediationAvailable = async () => true;
        },
      );
      expect(passkeyAutofillSupported()).toBe(true);
    });

    it('is false on browsers without the probe (Firefox, older Safari)', () => {
      expect(passkeyAutofillSupported()).toBe(false);
    });
  });

  describe('passkeyAutofillAvailable', () => {
    it('reports the probe verdict on a conditional-capable browser', async () => {
      vi.stubGlobal(
        'PublicKeyCredential',
        class {
          static isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
          static isConditionalMediationAvailable = async () => true;
        },
      );
      await expect(passkeyAutofillAvailable()).resolves.toBe(true);
    });

    it('is false without the probe, without calling anything', async () => {
      await expect(passkeyAutofillAvailable()).resolves.toBe(false);
    });

    it('is false when the probe itself throws', async () => {
      vi.stubGlobal(
        'PublicKeyCredential',
        class {
          static isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
          static isConditionalMediationAvailable = async () => {
            throw new Error('probe failed');
          };
        },
      );
      await expect(passkeyAutofillAvailable()).resolves.toBe(false);
    });
  });

  describe('signInWithPasskeyAutofill', () => {
    it('runs the ceremony in conditional mode with the abort signal', async () => {
      signInWithPasskeyMock.mockResolvedValue({ error: null });
      const controller = new AbortController();
      const result = await signInWithPasskeyAutofill(controller.signal);
      expect(result.ok).toBe(true);
      expect(signInWithPasskeyMock).toHaveBeenCalledWith({
        options: { mediation: 'conditional', signal: controller.signal },
      });
    });

    it('stays quiet on an aborted request (mapped to cancelled)', async () => {
      signInWithPasskeyMock.mockResolvedValue({
        error: Object.assign(new Error('aborted'), { name: 'AbortError' }),
      });
      const result = await signInWithPasskeyAutofill(new AbortController().signal);
      expect(result.ok).toBe(false);
      expect(result.cancelled).toBe(true);
    });

    it('maps a failure the user caused (expired challenge) to the inline message', async () => {
      signInWithPasskeyMock.mockResolvedValue({
        error: Object.assign(new Error('challenge expired'), {
          code: 'webauthn_challenge_expired',
        }),
      });
      const result = await signInWithPasskeyAutofill(new AbortController().signal);
      expect(result.ok).toBe(false);
      expect(result.cancelled).toBe(false);
      expect(result.error).toContain('expired');
    });

    it('never throws on an unexpected rejection', async () => {
      signInWithPasskeyMock.mockRejectedValue(new Error('network down'));
      const result = await signInWithPasskeyAutofill(new AbortController().signal);
      expect(result.ok).toBe(false);
      expect(result.error).not.toContain('network down');
    });
  });
});
