// Extracted from the profile route (card #137): the passkey panel — the
// add-a-passkey flow for accounts without one, and the confirmation for
// accounts with one. Owns the registration op and its busy/error state;
// the signed-in profile comes in as the Show accessor (`profile`).
import { revalidate } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { addPasskey } from '../../lib/passkey';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Section } from './Section';
import type { MeProfile } from '../../lib/auth';

export function PasskeySection(props: { profile: () => MeProfile }) {
  const offline = useOffline();
  const [passkeyBusy, setPasskeyBusy] = createSignal(false);
  const [passkeyError, setPasskeyError] = createSignal<string | null>(null);

  const addPass = async () => {
    setPasskeyBusy(true);
    setPasskeyError(null);
    const result = await addPasskey();
    setPasskeyBusy(false);
    // A dismissal is not an error (sign-in.tsx): stay quiet, try again later.
    if (!result.ok) {
      if (result.cancelled) return;
      setPasskeyError(result.error ?? 'Passkey registration failed — try again.');
      return;
    }
    revalidate('me'); // client-side-only change; the flag lives in the DB
  };

  return (
    <Section title="Passkey">
      <Show
        when={props.profile().has_passkey}
        fallback={
          <div class="flex flex-col gap-2">
            <p class="text-sm text-neutral-500 dark:text-neutral-400">
              Add a passkey (Face&nbsp;ID, Touch&nbsp;ID, Windows&nbsp;Hello, or a security key) to
              sign in without email links.
            </p>
            <button
              type="button"
              disabled={passkeyBusy() || offline()}
              class="w-fit rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
              onClick={() => void addPass()}
            >
              {passkeyBusy() ? 'Waiting for your device…' : 'Add a passkey'}
            </button>
            <OfflineNote />
            <Show when={passkeyError()}>
              <p role="alert" class="text-sm text-red-600 dark:text-red-400">
                {passkeyError()}
              </p>
            </Show>
          </div>
        }
      >
        <p class="text-sm text-emerald-600 dark:text-emerald-400">
          ✓ A passkey is set up — you can sign in with it on this device and any you add it to.
        </p>
      </Show>
    </Section>
  );
}
