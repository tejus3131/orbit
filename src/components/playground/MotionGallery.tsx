// Elevation levels, and the two moments that are replayed by hand. Menus,
// dialogs, sheets and toasts show their motion on their own pages.
import { For, Show, createSignal } from 'solid-js';

import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Row } from './GalleryParts';

const LEVELS = [
  ['0 — page and panes', 'bg-orb-bg'],
  ['1 — cards', 'bg-orb-surface shadow-orb-1'],
  ['2 — menu, toast, dragged', 'bg-orb-surface-2 shadow-orb-2'],
  ['3 — dialog, sheet', 'bg-orb-surface-3 shadow-orb-3'],
] as const;

export function MotionGallery() {
  // A new number remounts the example, which replays its animation.
  const [finished, setFinished] = createSignal(0);
  const [changed, setChanged] = createSignal(0);
  return (
    <>
      <Row label="Elevation">
        <For each={LEVELS}>
          {([label, cls]) => (
            <div class={['rounded-orb-md border border-orb-line p-orb-4 text-orb-xs', cls]}>
              {label}
            </div>
          )}
        </For>
      </Row>
      <Row label="Finishing — the one spring">
        <Button variant="secondary" onClick={() => setFinished((n) => n + 1)}>
          Finish
        </Button>
        <For each={[finished()]}>
          {() => (
            <Show when={finished() > 0}>
              <span class="orb-finish text-orb-success">
                <Icon name="check-circle" size={32} label="Finished" />
              </span>
            </Show>
          )}
        </For>
      </Row>
      <Row label="Someone else's change — one glow">
        <Button variant="secondary" onClick={() => setChanged((n) => n + 1)}>
          Replay
        </Button>
        <For each={[changed()]}>
          {() => (
            <div class="orb-glow rounded-orb-md border border-orb-line bg-orb-surface p-orb-3 text-orb-base shadow-orb-1">
              Ship the redesign
            </div>
          )}
        </For>
      </Row>
    </>
  );
}
