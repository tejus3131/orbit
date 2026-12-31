// The passkeys panel: what can sign this account in without email, add one,
// remove one. Listing and removing go straight to Supabase Auth with the
// person's own session, which only ever reaches their own passkeys.
import { revalidate } from '@solidjs/router';
import { For, Show, createEffect, createSignal, flush } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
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
  // Separate flags: "Add a passkey" must stay enabled during a removal, because
  // focus moves to it (a disabled button cannot take focus).
  const [adding, setAdding] = createSignal(false);
  const [removing, setRemoving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [passkeys, setPasskeys] = createSignal<Passkey[] | null>(null);
  const [confirming, setConfirming] = createSignal<string | null>(null);
  const [listFailed, setListFailed] = createSignal(false);
  const [removed, setRemoved] = createSignal(false);

  // Swapping "Remove…" for the confirm pair unmounts the focused button: put
  // focus on its replacement (the safe one, when confirming).
  const swap = (row: Element, id: string | null) => {
    setConfirming(id);
    flush();
    row.querySelector<HTMLButtonElement>('[data-focus]')?.focus();
  };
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

  const remove = async (row: Element, id: string) => {
    setRemoving(true);
    setError(null);
    setRemoved(false);
    const failure = await removePasskey(id);
    setRemoving(false);
    if (failure) {
      setError(failure);
      swap(row, null);
      return;
    }
    revalidate('me');
    await load();
    setConfirming(null);
    setRemoved(true);
    addRow?.querySelector('button')?.focus();
  };

  return (
    <Section title="Passkeys">
      <p class="text-orb-text-2">
        Sign in with Face&nbsp;ID, Touch&nbsp;ID, Windows&nbsp;Hello or a security key instead of an
        email link.
      </p>
      <Show when={passkeys()?.length}>
        <ul class="mt-orb-3 divide-y divide-orb-line rounded-orb-md border border-orb-line">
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
                <Show
                  when={confirming() === passkey.id}
                  fallback={
                    <Button
                      variant="ghost"
                      size="sm"
                      data-focus=""
                      disabled={adding() || removing() || offline()}
                      onClick={(event) => swap(event.currentTarget.closest('li')!, passkey.id)}
                    >
                      Remove…
                    </Button>
                  }
                >
                  <Button
                    variant="danger"
                    size="sm"
                    busy={removing()}
                    disabled={adding() || offline()}
                    onClick={(event) => void remove(event.currentTarget.closest('li')!, passkey.id)}
                  >
                    Remove passkey
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    data-focus=""
                    onClick={(event) => swap(event.currentTarget.closest('li')!, null)}
                  >
                    Keep
                  </Button>
                </Show>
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
