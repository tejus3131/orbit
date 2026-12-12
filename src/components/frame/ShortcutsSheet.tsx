// `?`: every shortcut that works here, and the switch for single keys.
import { For, createSignal } from 'solid-js';

import { allCommands } from '../../lib/commands/registry';
import { isMac, keyLabel } from '../../lib/commands/shortcuts';
import { Dialog } from '../ui/Dialog';
import { SingleKeysSwitch } from './SingleKeysSwitch';

export default function ShortcutsSheet(props: { onClose: () => void }) {
  const [query, setQuery] = createSignal('');
  const all = allCommands().filter((command) => command.keys);
  const shown = () =>
    all.filter((command) => command.title.toLowerCase().includes(query().trim().toLowerCase()));
  return (
    <Dialog open title="Keyboard shortcuts" onClose={() => props.onClose()}>
      <input
        data-orb
        class="mb-orb-2 w-full rounded-orb-sm border border-orb-line-2 bg-orb-surface px-orb-2 py-orb-1"
        placeholder="Find a shortcut…"
        aria-label="Find a shortcut"
        value={query()}
        onInput={(event) => setQuery(event.currentTarget.value)}
      />
      <ul class="divide-y divide-orb-line">
        <For each={shown()}>
          {(command) => (
            <li class="flex justify-between gap-orb-3 py-orb-1">
              <span>{command.title}</span>
              <kbd class="text-orb-text-2">{keyLabel(command.keys!, isMac())}</kbd>
            </li>
          )}
        </For>
      </ul>
      <div class="pt-orb-3">
        <SingleKeysSwitch />
      </div>
    </Dialog>
  );
}
