// The passkeys panel: what can sign this account in without email, add one,
// remove one. Listing and removing go straight to Supabase Auth with the
// person's own session, which only ever reaches their own passkeys.
import { revalidate } from '@solidjs/router';
import { For, Show, createEffect, createSignal } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { askFirst } from '../../lib/confirm';
import { addPasskey, listPasskeys, removePasskey, type Passkey } from '../../lib/passkey';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';
import { Section } from './Section';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function PasskeySection(props: { profile: () => MeProfile }) {
  const offline = useOffline();
  const [adding, setAdding] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [passkeys, setPasskeys] = createSignal<Passkey[] | null>(null);
  const [listFailed, setListFailed] = createSignal(false);
  const [removed, setRemoved] = createSignal(false);

  let addRow: HTMLDivElement | undefined;

  const load = async () => {
    const result = await listPasskeys();
    setListFailed(result === null);
    if (result) setPasskeys(result);
  };
  createEffect(
    () => offline(),
    (isOffline) => {
      if (!isOffline) void load();
    },
  );

  const add = async () => {
    setAdding(true);
    setError(null);
    const result = await addPasskey();
    setAdding(false);
    // A dismissal is not an error: stay quiet, try again later.
    if (!result.ok) {
      if (result.cancelled) return;
      setError(result.error ?? 'Passkey registration failed — try again.');
      return;
    }
    showToast({ message: 'Passkey added' });
    revalidate('me'); // client-side-only change; the flag lives in the DB
    await load();
  };

  const remove = async (id: string) => {
    setRemoved(false);
    const failure = await removePasskey(id);
    if (failure) throw new Error(failure);
    revalidate('me');
    await load();
    setRemoved(true);
    // The button pressed is gone with its row.
    setTimeout(() => addRow?.querySelector('button')?.focus());
  };

  return (
    <Section
      title="Passkeys"
      hint={
        <>
          Sign in with Face&nbsp;ID, Touch&nbsp;ID, Windows&nbsp;Hello or a security key instead of
          an email link.
        </>
      }
    >
      <Show when={passkeys()?.length}>
        <ul class="divide-y divide-orb-line rounded-orb-md border border-orb-line">
          <For each={passkeys()!}>
            {(passkey) => (
              <li class="flex flex-wrap items-center gap-orb-2 px-orb-3 py-orb-2">
                <div class="min-w-0 grow basis-40">
                  <p class="truncate font-medium">{passkey.friendly_name || 'Passkey'}</p>
                  <p class="text-orb-sm text-orb-text-3">
                    Added {day(passkey.created_at)}
                    {passkey.last_used_at ? `, last used ${day(passkey.last_used_at)}` : ''}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${passkey.friendly_name || 'passkey'}…`}
                  disabled={adding() || offline()}
                  onClick={() =>
                    askFirst({
                      title: `Remove ${passkey.friendly_name ? `“${passkey.friendly_name}”` : 'this passkey'}?`,
                      body: 'You can no longer sign in with it.',
                      note: 'An email link still works, and so do your other ways to sign in.',
                      action: 'Remove passkey',
                      run: () => remove(passkey.id),
                    })
                  }
                >
                  Remove…
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      {/* Offline or a failed read: the account's own flag still says whether one exists. */}
      <Show when={passkeys() === null && props.profile().has_passkey}>
        <p class="mt-orb-3 text-orb-text-2">
          A passkey is set up.
          {listFailed() ? ' The list could not be loaded just now.' : ''}
        </p>
      </Show>
      <p role="status" class={['mt-orb-2 text-orb-text-2 empty:hidden', { 'orb-done': removed() }]}>
        {removed() ? 'Passkey removed.' : ''}
      </p>
      <div ref={addRow} class="mt-orb-3 flex items-center gap-orb-2">
        <Button variant="secondary" busy={adding()} disabled={offline()} onClick={() => void add()}>
          {adding() ? 'Working…' : 'Add a passkey'}
        </Button>
        <OfflineNote />
      </div>
      <Show when={error()}>
        <p role="alert" class="mt-orb-2 text-orb-danger">
          {error()}
        </p>
      </Show>
    </Section>
  );
}
