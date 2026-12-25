import { revalidate } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { applyPriorityColors, savePriorityColors } from '../../lib/priority-colors';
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
    applyPriorityColors(next);
    try {
      await savePriorityColors(next);
      await revalidate('me');
    } catch {
      applyPriorityColors(!next);
      setFailed(true);
    } finally {
      setPicked(null);
      setBusy(false);
    }
  };

  return (
    <Section title="Cards">
      <p class="mb-orb-3 text-orb-text-2">
        Give each priority its own card colour, so urgent work stands out on a board. Only you see
        it, on all your devices.
      </p>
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
