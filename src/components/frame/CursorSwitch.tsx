import { createSignal, onSettled } from 'solid-js';

import { setSystemCursor, systemCursor } from '../../lib/system-cursor';
import { Checkbox } from '../ui/Choice';

export function CursorSwitch() {
  const [own, setOwn] = createSignal(true);
  onSettled(() => {
    setOwn(!systemCursor());
  });
  return (
    <Checkbox
      label="Orbit’s own cursor on this device"
      checked={own()}
      onChange={(checked) => {
        setOwn(checked);
        setSystemCursor(!checked);
      }}
    />
  );
}
