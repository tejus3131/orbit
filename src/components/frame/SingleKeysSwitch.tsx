import { createSignal, onSettled } from 'solid-js';

import { setSingleKeysOff, singleKeysOff } from '../../lib/commands/shortcuts';

export function SingleKeysSwitch() {
  const [on, setOn] = createSignal(true);
  onSettled(() => {
    setOn(!singleKeysOff());
  });
  return (
    <label class="flex items-center gap-orb-2 text-orb-md">
      <input
        type="checkbox"
        data-orb
        checked={on()}
        onChange={(event) => {
          setOn(event.currentTarget.checked);
          setSingleKeysOff(!event.currentTarget.checked);
        }}
      />
      Single-key shortcuts on this device
    </label>
  );
}
