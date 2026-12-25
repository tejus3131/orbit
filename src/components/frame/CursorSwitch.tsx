import { createSignal, onSettled } from 'solid-js';

import { setSystemCursor, systemCursor } from '../../lib/system-cursor';

export function CursorSwitch() {
  const [own, setOwn] = createSignal(true);
  onSettled(() => {
    setOwn(!systemCursor());
  });
  return (
    <label class="mt-orb-2 flex items-center gap-orb-2 text-orb-md">
      <input
        type="checkbox"
        data-orb
        checked={own()}
        onChange={(event) => {
          setOwn(event.currentTarget.checked);
          setSystemCursor(!event.currentTarget.checked);
        }}
      />
      Orbit’s own cursor on this device
    </label>
  );
}
