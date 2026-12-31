import { Show, createMemo, createSignal } from 'solid-js';

import { brand } from '../lib/brand';
import { getMe } from '../lib/auth';
import { answerTracking } from '../lib/consent-answer';
import { trackingChoice } from '../lib/tracking-choice';
import { useOffline } from '../lib/use-offline';
import { Switch } from './ui/Choice';

/** The way to change the answer later: in "Your data" and in the policy. Signed
 *  in it changes the account's answer, on every device. */
export function TrackingSwitch() {
  const me = createMemo(() => getMe());
  const offline = useOffline();
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const change = async (on: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      await answerTracking(on, me() ? 'settings' : 'visitor');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    // The notice reads this browser's answer once per page load.
    <Show when={trackingChoice() !== undefined}>
      <Switch
        label={`Record how I use ${brand.name}${me() ? '' : ' in this browser'}`}
        checked={trackingChoice() === 'on'}
        disabled={busy() || (me() !== null && offline())}
        onChange={(on) => void change(on)}
      />
      <Show when={failed()}>
        <p role="alert" class="text-orb-danger">
          That did not save. Try again.
        </p>
      </Show>
    </Show>
  );
}
