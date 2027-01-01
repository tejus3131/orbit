// The "Update ready" chip — the visible half of the outbox-aware SW
// update flow (lib/sw-update.ts). A new worker version installs and
// waits; this chip appears (under the top bar, where it covers no text box, passive — never a modal) and
// offers "Update now". The outbox rule is enforced in sw-update.ts: with
// pending edits, the update applies when the outbox drains even if the
// user never clicks; the button is the explicit-consent path.
import { Show, createSignal, onSettled } from 'solid-js';

import { applySwUpdate, onSwUpdate, swUpdateState, type SwUpdateState } from '../lib/sw-update';
import { Button } from './ui/Button';

export function SwUpdateChip() {
  const [waiting, setWaiting] = createSignal(swUpdateState().waiting);
  const [applying, setApplying] = createSignal(false);

  onSettled(() => onSwUpdate((state: SwUpdateState) => setWaiting(state.waiting)));

  const updateNow = () => {
    setApplying(true);
    applySwUpdate(); // the guarded controllerchange reload follows
  };

  return (
    <Show when={waiting()}>
      <div class="fixed top-14 right-orb-4 z-[60] flex items-center gap-orb-3 rounded-orb-md border border-orb-line bg-orb-surface-2 py-orb-2 pr-orb-2 pl-orb-4 text-orb-md text-orb-text shadow-orb-2">
        <span class="font-medium">Update ready</span>
        <Button size="sm" busy={applying()} onClick={updateNow}>
          {applying() ? 'Updating…' : 'Update now'}
        </Button>
      </div>
    </Show>
  );
}
