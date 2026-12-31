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
import { Button } from '../ui/Button';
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
    <Section title="Sessions">
      <p class="font-medium">Sign out of all devices</p>
      <p class="text-orb-text-2">
        The menu's Sign out ends only the device you're on. This ends every session for your
        account, on every browser and device — for when a shared or lost device stays signed in.
      </p>
      <Show
        when={confirmSignOutEverywhere() === 'idle'}
        fallback={
          <div class="mt-orb-3 flex flex-col gap-orb-3">
            <div>
              <p>
                Sign out on every device — this browser included. You can sign back in anytime with
                a passkey or an email link.
              </p>
              <p class="mt-orb-1 text-orb-sm text-orb-text-2">
                AI agent (MCP) connections are NOT revoked — they stay connected until you remove
                them under Agents.
              </p>
            </div>
            <form
              class="flex items-center gap-orb-2"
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
              <Button
                type="submit"
                variant="danger"
                busy={signingOutEverywhere()}
                disabled={offline()}
              >
                {signingOutEverywhere() ? 'Signing out…' : 'Sign out everywhere'}
              </Button>
              <Button variant="ghost" onClick={() => setConfirmSignOutEverywhere('idle')}>
                Cancel
              </Button>
            </form>
          </div>
        }
      >
        <div class="mt-orb-3">
          <Button
            variant="secondary"
            disabled={offline()}
            onClick={() => {
              setConfirmSignOutEverywhere('confirm');
              // #273 — name the subscription while the confirm step opens.
              void currentPushEndpoint().then(setPushEndpoint);
            }}
          >
            Sign out of all devices…
          </Button>
        </div>
        <Show when={offline()}>
          <p class="mt-1">
            <OfflineNote />
          </p>
        </Show>
      </Show>
    </Section>
  );
}
