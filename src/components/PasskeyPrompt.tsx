import { revalidate } from '@solidjs/router';
import { Show, createSignal, onSettled } from 'solid-js';

import { MeProfile } from '../lib/auth';
import {
  addPasskey,
  dismissPasskeyPrompt,
  hasPlatformAuthenticator,
  passkeyPromptDismissed,
  passkeysSupported,
} from '../lib/passkey';
import { showToast } from '../lib/toasts';
import { useOffline } from '../lib/use-offline';
import { OfflineNote } from './OfflineNote';
import { Button } from './ui/Button';

/**
 * The "add a passkey" prompt, shown to signed-in users without one.
 * New accounts land here right after their first magic-link sign-in:
 * passkey is the default way back in, the link was the one-time door.
 *
 * The passkey is created FOR the signed-in account — the ceremony runs
 * under the active session, so the credential is bound to this account's
 * user id and can only ever sign back into it. The copy says so.
 */
export function PasskeyPrompt(props: { profile: () => MeProfile }) {
  const [dismissed, setDismissed] = createSignal(passkeyPromptDismissed());
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [cancelled, setCancelled] = createSignal(false);
  const [done, setDone] = createSignal(false);
  const [platform, setPlatform] = createSignal<boolean | null>(null);
  // #255 — the ceremony registers server-side: offline the button
  // waits, disabled with the why.
  const offline = useOffline();

  // Client-only: the dismissal state lives in localStorage, which the
  // server render can't see — rendering it during SSR would ship a card
  // the client then removes, leaving a dead ghost behind (the "maybe
  // later stops working" bug). Mount after hydration settles instead.
  const [mounted, setMounted] = createSignal(false);
  onSettled(() => {
    setMounted(true);
    void hasPlatformAuthenticator().then(setPlatform);
  });

  const register = async () => {
    setBusy(true);
    setError(null);
    setCancelled(false);
    const result = await addPasskey();
    setBusy(false);
    if (!result.ok) {
      setCancelled(result.cancelled === true);
      setError(result.cancelled ? null : (result.error ?? 'Passkey registration failed.'));
      return;
    }
    // The identities trigger flipped profiles.has_passkey; refetch `me`
    // so every consumer (this prompt included) sees it immediately.
    revalidate('me');
    setDone(true);
    showToast({ message: 'Passkey added. It signs you in from now on.' });
  };

  const hide = () => {
    dismissPasskeyPrompt();
    setDismissed(true);
  };

  // No platform authenticator and no support at all: don't render a
  // button that can only fail — the profile's email-link path remains.
  const supported = () => mounted() && passkeysSupported() && platform() !== false;

  return (
    <Show when={mounted() && !dismissed() && !props.profile().has_passkey && !done()}>
      <Show
        when={supported()}
        fallback={
          <div class="rounded-orb-md border border-orb-line bg-orb-bg-1 px-orb-4 py-orb-3 text-orb-md">
            <p class="font-medium text-orb-text">Passkeys aren't available in this browser</p>
            <p class="text-orb-text-2">You can keep signing in with your one-time email link.</p>
          </div>
        }
      >
        <div class="flex flex-col gap-orb-3 rounded-orb-md border border-orb-line bg-orb-surface px-orb-4 py-orb-3 text-orb-md sm:flex-row sm:items-center">
          <div class="flex-1">
            <p class="font-semibold text-orb-text">Sign in faster next time</p>
            <p class="text-orb-text-2">
              Add a passkey for{' '}
              <span class="font-medium">{props.profile().email || 'your account'}</span> —
              Face&nbsp;ID, Touch&nbsp;ID, Windows&nbsp;Hello, or a security key. It signs in only
              this account, no email link needed.
            </p>
            <Show when={error()}>
              <p role="alert" class="mt-orb-1 text-orb-danger">
                {error()}
              </p>
            </Show>
            <Show when={cancelled()}>
              <p role="status" class="mt-orb-1 text-orb-sm text-orb-text-2">
                Cancelled — the passkey wasn't added. Try again whenever you like.
              </p>
            </Show>
          </div>
          <div class="flex items-center gap-orb-2">
            <Button
              variant="secondary"
              busy={busy()}
              disabled={offline()}
              onClick={() => void register()}
            >
              {busy() ? 'Waiting for your device…' : 'Add passkey'}
            </Button>
            <OfflineNote />
            <Button variant="ghost" onClick={hide}>
              Maybe later
            </Button>
          </div>
        </div>
      </Show>
    </Show>
  );
}
