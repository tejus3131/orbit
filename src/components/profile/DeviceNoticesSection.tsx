// Whether notifications reach this device with Orbit closed, what is in the way
// when they do not, and a test.
import { Match, Show, Switch, createSignal, onSettled } from 'solid-js';

import { brand } from '../../lib/brand';
import { sendTestPush } from '../../lib/push';
import { pushHere, subscribeHere, type PushHere } from '../../lib/push-device';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';
import { Section } from './Section';

const SAID = {
  sent: 'Sent. It should arrive in a few seconds.',
  quiet: 'Nothing was sent: your status is set to do not disturb.',
  nowhere: 'It could not be sent. Reload the page and try again.',
  failed: 'Your browser could not set them up. Try again.',
};

export function DeviceNoticesSection() {
  const offline = useOffline();
  const [here, setHere] = createSignal<PushHere | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [said, setSaid] = createSignal<keyof typeof SAID | null>(null);
  onSettled(() => void setHere(pushHere()));

  const act = async (run: () => Promise<keyof typeof SAID | null>) => {
    setBusy(true);
    setSaid(null);
    setSaid(await run().catch(() => 'nowhere' as const));
    setBusy(false);
  };
  const subscribe = async () =>
    (await subscribeHere(await navigator.serviceWorker.register('/sw.js'))) === 'failed';
  const turnOn = () =>
    act(async () => {
      await Notification.requestPermission();
      setHere(pushHere());
      return (await subscribe()) ? 'failed' : null;
    });
  const test = () => act(async () => ((await subscribe()) ? 'failed' : sendTestPush()));

  return (
    <Section title="This device">
      <p class="mb-orb-3 text-orb-text-2">
        <Switch
          fallback={`Messages, mentions and requests reach you here with ${brand.name} closed.`}
        >
          <Match when={here() === 'off'}>
            Notifications are off here. Turn them on to hear of messages and mentions with{' '}
            {brand.name} closed.
          </Match>
          <Match when={here() === 'blocked'}>
            This browser blocks notifications from {brand.name}. Allow them in the browser’s
            settings for this site, then reload.
          </Match>
          <Match when={here() === 'home-screen'}>
            On an iPhone or iPad, notifications need {brand.name} on your Home Screen. In Safari,
            tap Share, then “Add to Home Screen”. Open it from there and turn them on.
          </Match>
          <Match when={here() === 'unsupported'}>This browser cannot show notifications.</Match>
        </Switch>
      </p>
      <Show when={here() === 'on' || here() === 'off'}>
        <div class="flex flex-wrap items-center gap-orb-3">
          <Show
            when={here() === 'on'}
            fallback={
              <Button busy={busy()} disabled={offline()} onClick={() => void turnOn()}>
                Turn on
              </Button>
            }
          >
            <Button
              variant="secondary"
              busy={busy()}
              disabled={offline()}
              onClick={() => void test()}
            >
              Send a test
            </Button>
          </Show>
          <OfflineNote />
        </div>
      </Show>
      <p role="status" class="mt-orb-2 text-orb-text-2 empty:hidden">
        {(() => {
          const now = said();
          return now ? SAID[now] : '';
        })()}
      </p>
    </Section>
  );
}
