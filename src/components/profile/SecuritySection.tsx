// The security panel: signing out of every device.
import { useAction } from '@solidjs/router';
import { createMemo } from 'solid-js';

import { getMe, signOutAllDevices } from '../../lib/auth';
import { cacheClear } from '../../lib/cache';
import { askFirst } from '../../lib/confirm';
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
  const signOutEverywhere = useAction(signOutAllDevices);

  const run = async () => {
    const form = new FormData();
    // #273: read before the browser lets go of it below.
    form.set('push_endpoint', await currentPushEndpoint());
    // The same as the menu's sign-out: nothing of the account stays here
    // (ADR-0022), and the other tabs hear it once the session has ended (#114).
    cacheClear();
    outboxPurgeUser(me()?.id ?? '');
    armSignOut(me()?.id ?? '');
    void releaseLocalPushSubscription();
    await signOutEverywhere(form);
  };

  return (
    <Section title="Sessions">
      <p class="font-medium">Sign out of all devices</p>
      <p class="text-orb-text-2">
        The menu's Sign out ends only the device you're on. This ends every session for your
        account, on every browser and device — for when a shared or lost device stays signed in.
      </p>
      <div class="mt-orb-3 flex items-center gap-orb-2">
        <Button
          variant="secondary"
          disabled={offline()}
          onClick={() =>
            askFirst({
              title: 'Sign out of all devices?',
              body: 'Every browser and device is signed out, this one included.',
              note: 'AI agent (MCP) connections are NOT revoked: they stay connected until you remove them under Agents.',
              action: 'Sign out everywhere',
              run,
            })
          }
        >
          Sign out of all devices…
        </Button>
        <OfflineNote />
      </div>
    </Section>
  );
}
