import { Show, createSignal } from 'solid-js';

import { choosePriorityColors } from '../../lib/priority-colors';
import { track } from '../../lib/telemetry';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Switch } from '../ui/Choice';
import { Section } from './Section';

export function PriorityColorsSection(props: { on: boolean }) {
  const offline = useOffline();
  // What was just picked, until the account's own answer says the same.
  const [picked, setPicked] = createSignal<boolean | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);

  const change = async (next: boolean) => {
    setPicked(next);
    setBusy(true);
    setFailed(false);
    try {
      await choosePriorityColors(next);
      track('setting_changed', { setting: 'priority_colors', value: next });
    } catch {
      setFailed(true);
    } finally {
      setPicked(null);
      setBusy(false);
    }
  };

  return (
    <Section
      title="Cards"
      hint={
        <>
          Give each priority its own card colour, so urgent work stands out on a board. Only you see
          it, on all your devices.
        </>
      }
    >
      <div class="flex flex-wrap items-center gap-orb-3">
        <Switch
          label="Colour cards by priority"
          checked={picked() ?? props.on}
          disabled={busy() || offline()}
          onChange={(next) => void change(next)}
        />
        <OfflineNote />
      </div>
      <Show when={failed()}>
        <p role="alert" class="mt-orb-2 text-orb-danger">
          Couldn’t save that. Try again.
        </p>
      </Show>
    </Section>
  );
}
