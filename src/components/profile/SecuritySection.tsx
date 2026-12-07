// Extracted from the profile route (card #137): the security panel —
// the two-step "sign out of all devices" confirm. The POST goes to the
// sign-out action exactly as before; the route-level side effects (cache
// clear, outbox purge) stay in the submit handler, moved verbatim.
import { Show, createMemo, createSignal } from 'solid-js';

import { getMe, signOutAllDevices } from '../../lib/auth';
import { cacheClear } from '../../lib/cache';
import { outboxPurgeUser } from '../../lib/outbox-store';
import { currentPushEndpoint, releaseLocalPushSubscription } from '../../lib/push-release';
import { armSignOut } from '../../lib/session-events';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Section } from './Section';

export function SecuritySection() {
  const me = createMemo(() => getMe());
  const offline = useOffline();
  const [confirmSignOutEverywhere, setConfirmSignOutEverywhere] = createSignal<'idle' | 'confirm'>(
    'idle',
  );
  const [signingOutEverywhere, setSigningOutEverywhere] = createSignal(false);
  // #273 — the browser's push endpoint, captured when the confirm step
  // opens so the form can carry it to the server action. Empty when push
  // isn't set up (the removal then no-ops).
  const [pushEndpoint, setPushEndpoint] = createSignal('');

  return (
    <Section title="Security">
      <p class="text-sm font-medium">Sign out of all devices</p>
      <p class="mt-0.5 text-sm text-neutral-500 dark:text-neutral-400">
        The menu's Sign out ends only the device you're on. This ends every session for your
        account, on every browser and device — for when a shared or lost device stays signed in.
      </p>
      <Show
        when={confirmSignOutEverywhere() === 'idle'}
        fallback={
          <div class="mt-3 flex flex-col gap-3">
            <div>
              <p class="text-sm text-neutral-600 dark:text-neutral-300">
                Sign out on every device — this browser included. You can sign back in anytime with
                a passkey or an email link.
              </p>
              <p class="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                AI agent (MCP) connections are NOT revoked — they stay connected until you remove
                them from MCP connections above.
              </p>
            </div>
            <form
              class="flex items-center gap-2"
              action={signOutAllDevices}
              method="post"
              // Same rule as the menu's sign-out: no cached data
              // outlives the session on a shared device.
              onSubmit={() => {
                cacheClear();
                // Queued edits must never replay under another
                // account (ADR-0022): purged like the menu's sign-out.
                outboxPurgeUser(me()?.id ?? '');
                // #114: arm the strong broadcast exactly as the menu's
                // sign-out does — at submit, before the POST. The
                // message still goes out only when the session read
                // confirms the end (session-events owns the ordering);
                // a failed POST leaves the arm speaking for this same
                // user's next real end, the intent the failed attempt
                // carried anyway.
                armSignOut(me()?.id ?? '');
                // #273 — the browser stops holding the subscription as
                // the POST goes; the server row goes inside the action
                // itself, ordered before the session ends. Best-effort.
                void releaseLocalPushSubscription();
                setSigningOutEverywhere(true);
              }}
            >
              <input type="hidden" name="push_endpoint" value={pushEndpoint()} />
              <button
                type="submit"
                disabled={signingOutEverywhere() || offline()}
                class="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-60"
              >
                {signingOutEverywhere() ? 'Signing out…' : 'Sign out everywhere'}
              </button>
              <button
                type="button"
                class="rounded-lg px-3 py-2 text-sm font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                onClick={() => setConfirmSignOutEverywhere('idle')}
              >
                Cancel
              </button>
            </form>
          </div>
        }
      >
        <button
          type="button"
          disabled={offline()}
          class="mt-3 w-fit rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-800"
          onClick={() => {
            setConfirmSignOutEverywhere('confirm');
            // #273 — name the subscription while the confirm step opens.
            void currentPushEndpoint().then(setPushEndpoint);
          }}
        >
          Sign out of all devices…
        </button>
        <Show when={offline()}>
          <p class="mt-1">
            <OfflineNote />
          </p>
        </Show>
      </Show>
    </Section>
  );
}
