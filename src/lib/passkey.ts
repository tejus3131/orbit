// Client-side passkey helpers. The WebAuthn ceremony has to run in the
// browser (navigator.credentials), so these use the cookie-sharing browser
// client; the profiles.has_passkey flag is synced by a database trigger on
// auth.webauthn_credentials, and callers revalidate `me` to pick it up.
import type { AuthError } from '@supabase/supabase-js';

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
 * is NOT an error — it gets its own marker so callers can stay quiet.
 */
export function passkeyError(error: unknown): { cancelled: boolean; message: string } {
  if (error instanceof Error) {
    if (error.name === 'NotAllowedError') {
      // The user dismissed the browser prompt, or the ceremony timed out —
      // indistinguishable by design (WebAuthn does not reveal which).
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
    if (error.name === 'NotSupportedError' || error.name === 'AbortError') {
      return { cancelled: error.name === 'AbortError', message: 'Passkeys are unavailable here.' };
    }
    const auth = error as AuthError;
    if (auth.code === 'webauthn_challenge_expired') {
      return { cancelled: false, message: 'The passkey prompt expired — try again.' };
    }
    if (error.message) return { cancelled: false, message: error.message };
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
