import { createSignal, onSettled } from 'solid-js';

import { setSingleKeysOff, singleKeysOff } from '../../lib/commands/shortcuts';
import { Checkbox } from '../ui/Choice';

export function SingleKeysSwitch() {
  const [on, setOn] = createSignal(true);
  onSettled(() => {
    setOn(!singleKeysOff());
  });
  return (
    <Checkbox
      label="Single-key shortcuts on this device"
      checked={on()}
      onChange={(checked) => {
        setOn(checked);
        setSingleKeysOff(!checked);
      }}
    />
  );
}
