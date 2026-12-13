// Client-side passkey helpers. The WebAuthn ceremony has to run in the
// browser (navigator.credentials), so these use the cookie-sharing browser
// client; the profiles.has_passkey flag is synced by a database trigger on
// auth.webauthn_credentials, and callers revalidate `me` to pick it up.
import type { AuthError } from '@supabase/supabase-js';

import { logError } from './logger';
import { browserClient } from './supabase-client';

/** True when the browser exposes a WebAuthn platform at all. */
export function passkeysSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.isSecureContext &&
    typeof PublicKeyCredential !== 'undefined' &&
    typeof window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
  );
}

/** True when THIS device has a platform authenticator (Touch ID, Windows
 *  Hello, an Android passkey store). A roaming security key still works
 *  without one, but the common case is platform — used to tailor copy. */
export async function hasPlatformAuthenticator(): Promise<boolean> {
  if (!passkeysSupported()) return false;
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/**
 * Map any passkey-ceremony failure to a user-facing sentence. Cancellation
 * is NOT an error — it gets its own marker so callers can stay quiet. No
 * branch surfaces the browser's raw `error.message`: the platform/auth-js
 * messages are spec English ("a Non-Webauthn related error has occurred")
 * that would only confuse; unmapped errors collapse to friendly generic
 * copy and the raw error is logged (name + stack only) for diagnosis.
 */
export function passkeyError(error: unknown): { cancelled: boolean; message: string } {
  if (error instanceof Error) {
    if (error.name === 'NotAllowedError') {
      // The user dismissed the browser prompt, or the ceremony timed out —
      // indistinguishable by design (WebAuthn does not reveal which).
      return { cancelled: true, message: 'Passkey sign-in was cancelled.' };
    }
    if (error.name === 'AbortError') {
      // auth-js's WebAuthnAbortService cancels a prior ceremony when a
      // second one starts — its own abort, not the platform's. Treated
      // like a dismissal: nothing went wrong for the person.
      return { cancelled: true, message: 'Passkey sign-in was cancelled.' };
    }
    if (error.name === 'InvalidStateError') {
      return {
        cancelled: false,
        message: 'A passkey for this account already exists on this device.',
      };
    }
    if (error.name === 'SecurityError') {
      return {
        cancelled: false,
        message: 'The passkey does not belong to this site — sign in with your email link.',
      };
    }
    if (error.name === 'NotSupportedError') {
      return { cancelled: false, message: 'Passkeys are unavailable here.' };
    }
    if (error.name === 'OperationError') {
      // The authenticator itself failed mid-ceremony (WebAuthn's catch-all
      // for an operation the device could not carry out).
      return {
        cancelled: false,
        message: "The security key or device couldn't complete the sign-in — try again.",
      };
    }
    if (error.name === 'EncodingError' || error.name === 'DataError') {
      // Encoding: the credential response could not be serialised for the
      // server. Data: a malformed field in the ceremony's inputs.
      return {
        cancelled: false,
        message: 'Something was wrong with the sign-in request — reload and try again.',
      };
    }
    const auth = error as AuthError;
    if (auth.code === 'webauthn_challenge_expired') {
      return { cancelled: false, message: 'The passkey prompt expired — try again.' };
    }
    if (error.name === 'UnknownError') {
      return {
        cancelled: false,
        message: "The security key or device couldn't complete the sign-in — try again.",
      };
    }
    if (error.name === 'TypeError') {
      return {
        cancelled: false,
        message: 'Something was wrong with the sign-in request — reload and try again.',
      };
    }
    if (
      error.name === 'ConstraintError' ||
      error.name === 'WebAuthnUnknownError' ||
      error.name === 'AuthUnknownError' ||
      error.name === 'AuthApiError'
    ) {
      // Constraint: the authenticator couldn't meet the requested options.
      // AuthApiError here is a non-expiry server rejection (rate limit, 5xx).
      // WebAuthnUnknownError / AuthUnknownError: auth-js wrapping something
      // it didn't recognize. All of them read the same to the person.
      return { cancelled: false, message: "Couldn't reach sign-in — try again in a moment." };
    }
    // Unmapped: the raw message never travels (it is browser/provider
    // English), but name + stack are logged so the failure stays diagnosable.
    logError('passkey', 'unmapped_ceremony_error', error);
  }
  return { cancelled: false, message: 'Passkey sign-in failed — try again.' };
}

/**
 * Run the passkey registration ceremony for the signed-in user.
 * Resolves ok:false (never throws) so callers can render the error inline.
 */
export async function addPasskey(): Promise<{ ok: boolean; error?: string; cancelled?: boolean }> {
  const client = browserClient();
  if (!client) {
    return { ok: false, error: 'Passkeys are unavailable — check your configuration.' };
  }
  if (!passkeysSupported()) {
    return {
      ok: false,
      error: 'This browser does not support passkeys — use your email link instead.',
    };
  }
  const { error } = await client.auth.registerPasskey().catch((cause: unknown) => ({
    // A thrown ceremony (network, aborted context) resolves to the same
    // inline-error shape — the caller never sees a rejection.
    error: cause,
  }));
  if (error) {
    const mapped = passkeyError(error);
    return { ok: false, error: mapped.message, cancelled: mapped.cancelled };
  }
  return { ok: true };
}

export type Passkey = {
  id: string;
  friendly_name?: string;
  created_at: string;
  last_used_at?: string;
};

/** The signed-in account's passkeys, or null when they can't be read. */
export async function listPasskeys(): Promise<Passkey[] | null> {
  try {
    const result = await browserClient()?.auth.passkey.list();
    return result && !result.error ? result.data : null;
  } catch {
    return null;
  }
}

/** Remove one of the account's passkeys; resolves to a message on failure. */
export async function removePasskey(passkeyId: string): Promise<string | null> {
  try {
    const result = await browserClient()?.auth.passkey.delete({ passkeyId });
    if (result && !result.error) return null;
  } catch (cause) {
    logError('passkey', 'remove_failed', cause);
  }
  return "Couldn't remove the passkey — try again in a moment.";
}

/**
 * Run the passkey sign-in ceremony. The ceremony is DISCOVERABLE: the
 * browser shows only passkeys enrolled for this site (rp.id), so the
 * account it resolves to is always the one that created the credential —
 * no email is needed to pick it. Resolves ok:false (never throws).
 */
export async function signInWithPasskey(): Promise<{
  ok: boolean;
  error?: string;
  cancelled?: boolean;
}> {
  const client = browserClient();
  if (!client) {
    return { ok: false, error: 'Passkeys are unavailable — email a link instead.' };
  }
  if (!passkeysSupported()) {
    return {
      ok: false,
      error: 'This browser does not support passkeys — use your email link instead.',
    };
  }
  const { error } = await client.auth.signInWithPasskey().catch((cause: unknown) => ({
    // A thrown ceremony (network, aborted context) resolves to the same
    // inline-error shape — the caller never sees a rejection.
    error: cause,
  }));
  if (error) {
    const mapped = passkeyError(error);
    return { ok: false, error: mapped.message, cancelled: mapped.cancelled };
  }
  return { ok: true };
}

/**
 * WebAuthn Conditional UI (#110): passkeys offered through the autofill
 * prompt on the sign-in field, instead of only the modal ceremony. The
 * browser shows the field's passkey hint while the person types; picking
 * one runs the same discoverable sign-in with `mediation: 'conditional'`.
 */

/** True when the browser implements Conditional UI at all. Distinct from
 *  `passkeysSupported()`: the `isConditionalMediationAvailable` probe
 *  only exists on the browsers that implement it (Chrome, Safari 18+);
 *  Firefox and older Safari simply never see the field's passkey hint
 *  and keep the button as the only passkey door. */
export function passkeyAutofillSupported(): boolean {
  return (
    passkeysSupported() &&
    typeof window.PublicKeyCredential?.isConditionalMediationAvailable === 'function'
  );
}

/** The full autofill gate: the API present AND this device actually has
 *  a platform authenticator to offer. Async because the availability
 *  probe is; the conditional request starts only when this resolves
 *  true, so an unsupported device never gets a silent pending promise. */
export async function passkeyAutofillAvailable(): Promise<boolean> {
  if (!passkeyAutofillSupported()) return false;
  try {
    return await window.PublicKeyCredential.isConditionalMediationAvailable();
  } catch {
    return false;
  }
}

/**
 * Run the passkey sign-in ceremony in CONDITIONAL (autofill) mode. The
 * browser attaches the passkey offer to the field's autofill instead of
 * showing a modal; `signal` aborts it the moment an explicit flow takes
 * over (a form submit, the passkey button) — WebAuthn requires a
 * conditional request never collide with an explicit ceremony. Resolves
 * ok:false (never throws); an abort maps to `cancelled` so callers stay
 * quiet.
 */
export async function signInWithPasskeyAutofill(signal: AbortSignal): Promise<{
  ok: boolean;
  error?: string;
  cancelled?: boolean;
}> {
  const client = browserClient();
  if (!client || !passkeysSupported()) {
    return { ok: false, cancelled: true };
  }
  const { error } = await client.auth
    .signInWithPasskey({ options: { mediation: 'conditional', signal } })
    .catch((cause: unknown) => ({
      // A thrown ceremony (the abort itself, network) resolves to the
      // same inline-error shape — the caller never sees a rejection.
      error: cause,
    }));
  if (error) {
    const mapped = passkeyError(error);
    return { ok: false, error: mapped.message, cancelled: mapped.cancelled };
  }
  return { ok: true };
}

/** Has the person dismissed the "add a passkey" prompt recently?
 * "Maybe later" means exactly that — not "never ask again" — so the
 * dismissal persists in localStorage for 24 hours, surviving refreshes
 * and new tabs; after that the prompt comes back. */
const DISMISS_KEY = 'orbit:passkey-prompt-dismissed-at';
const DISMISS_MS = 24 * 60 * 60 * 1000;

export function passkeyPromptDismissed(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) ?? '0');
    return Number.isFinite(at) && Date.now() - at < DISMISS_MS;
  } catch {
    return false;
  }
}

export function dismissPasskeyPrompt(): void {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    // Storage is best-effort; the prompt just reappears sooner.
  }
}
